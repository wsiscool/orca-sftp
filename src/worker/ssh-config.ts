import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { HostProfile } from '../shared/types.ts'

interface SshConfigBlock {
  patterns: string[]
  options: Record<string, string>
}

function getDefaultUsername(): string {
  try {
    const info = os.userInfo()
    if (info.username) return info.username
  } catch {
    // 忽略部分无 TTY/受限环境下的 userInfo 异常
  }
  return process.env.USER || process.env.USERNAME || 'root'
}

/** 展开路径开头的 ~ 为指定 homeDir */
export function expandTilde(inputPath: string, homeDir: string = os.homedir()): string {
  const trimmed = inputPath.trim()
  if (trimmed === '~') return homeDir
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(homeDir, trimmed.slice(2))
  }
  return trimmed
}

/** 去除成对双引号或单引号 */
function unquote(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/** 按空白拆分参数，尊重双引号 */
function splitArgs(input: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false
  let quoteChar = ''

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (inQuotes) {
      if (ch === quoteChar) {
        inQuotes = false
        quoteChar = ''
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      inQuotes = true
      quoteChar = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        result.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }

  if (current.length > 0) {
    result.push(current)
  }
  return result
}

/** 解析单行 OpenSSH 指令（兼容空格与 = 分隔） */
function parseDirectiveLine(rawLine: string): { key: string; value: string } | null {
  const line = rawLine.trim()
  if (!line || line.startsWith('#')) return null

  const match = line.match(/^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.*)$/)
  if (!match) return null

  return {
    key: match[1].toLowerCase(),
    value: match[2].trim()
  }
}

/** 将 OpenSSH 通配符 pattern 转换为正则表达式 */
function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  const regexStr = escaped.replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${regexStr}$`, 'i')
}

/** 判断 pattern 是否为通配符或否定模式 */
function isWildcardOrNegatedPattern(pattern: string): boolean {
  return !pattern || pattern.startsWith('!') || pattern.includes('*') || pattern.includes('?')
}

/** 判断具名主机 alias 是否匹配 Host 块的 patterns 列表 */
function matchesHostPatterns(alias: string, patterns: string[]): boolean {
  let matchedPositive = false
  for (const pat of patterns) {
    if (!pat) continue
    if (pat.startsWith('!')) {
      const negPat = pat.slice(1)
      if (negPat && wildcardToRegExp(negPat).test(alias)) {
        return false
      }
    } else if (wildcardToRegExp(pat).test(alias)) {
      matchedPositive = true
    }
  }
  return matchedPositive
}

/**
 * 解析 SSH 配置文本为 HostProfile 列表。
 * 遵循 OpenSSH first-match-wins 规则，自动忽略纯通配符主机（如 Host *），
 * 但会将通配符块中的默认配置继承合并到具名主机上。
 */
export function parseSshConfigContent(content: string): HostProfile[] {
  const blocks: SshConfigBlock[] = []
  let currentBlock: SshConfigBlock = { patterns: ['*'], options: {} }
  let hasGlobalOptions = false

  const lines = content.split(/\r?\n/)
  for (const rawLine of lines) {
    const directive = parseDirectiveLine(rawLine)
    if (!directive) continue

    const { key, value } = directive
    if (key === 'host') {
      if (hasGlobalOptions || blocks.length > 0 || currentBlock.patterns[0] !== '*') {
        // 仅当全局块有选项时才推入全局块
        if (blocks.length === 0 && hasGlobalOptions) {
          blocks.push(currentBlock)
        }
      }
      const patterns = splitArgs(value)
      currentBlock = { patterns, options: {} }
      blocks.push(currentBlock)
      continue
    }

    if (key === 'match') {
      // Match 块不作为独立具名主机块，但必须切换 currentBlock 防止其选项污染上一个 Host 块
      currentBlock = { patterns: [], options: {} }
      continue
    }

    if (key === 'include') {
      // Include 在 loadSshConfigHosts 中预先展开
      continue
    }

    if (blocks.length === 0) {
      hasGlobalOptions = true
    }

    // OpenSSH 同块内同样遵循 first-match-wins
    if (!(key in currentBlock.options)) {
      currentBlock.options[key] = unquote(value)
    }
  }

  if (blocks.length === 0 && hasGlobalOptions) {
    blocks.push(currentBlock)
  }

  // 收集所有非通配符具名主机别名（保持首次出现顺序）
  const aliases: string[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    for (const pat of block.patterns) {
      if (isWildcardOrNegatedPattern(pat)) continue
      if (!seen.has(pat)) {
        seen.add(pat)
        aliases.push(pat)
      }
    }
  }

  const defaultUser = getDefaultUsername()
  const hosts: HostProfile[] = []

  for (const alias of aliases) {
    const merged: Record<string, string> = {}
    for (const block of blocks) {
      if (!matchesHostPatterns(alias, block.patterns)) continue
      for (const [k, v] of Object.entries(block.options)) {
        if (!(k in merged)) {
          merged[k] = v
        }
      }
    }

    const hostname = merged.hostname || alias
    const parsedPort = merged.port ? Number.parseInt(merged.port, 10) : 22
    const port =
      Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 22
    const username = merged.user || defaultUser
    const identityFile = merged.identityfile || undefined
    const proxyJump = merged.proxyjump && merged.proxyjump.toLowerCase() !== 'none'
      ? merged.proxyjump
      : undefined

    hosts.push({
      id: `ssh:${alias}`,
      name: alias,
      hostname,
      port,
      username,
      source: 'ssh-config',
      authType: identityFile ? 'key' : 'agent',
      ...(identityFile ? { identityFile } : {}),
      ...(proxyJump ? { proxyJump } : {}),
      ...(merged.stricthostkeychecking
        ? { strictHostKeyChecking: merged.stricthostkeychecking }
        : {}),
      ...(merged.userknownhostsfile ? { userKnownHostsFile: merged.userknownhostsfile } : {}),
      ...(merged.hostkeyalias ? { hostKeyAlias: merged.hostkeyalias } : {})
    })
  }

  return hosts
}

/** 展开单条 Include 模式（支持相对 ~/.ssh 路径、~ 路径及文件名通配符 * / ?） */
async function resolveIncludePattern(
  pattern: string,
  sshDir: string,
  homeDir: string
): Promise<string[]> {
  let targetPath = expandTilde(pattern, homeDir)
  if (!path.isAbsolute(targetPath)) {
    targetPath = path.join(sshDir, targetPath)
  }

  // 无通配符直接检查文件
  if (!targetPath.includes('*') && !targetPath.includes('?')) {
    try {
      const stat = await fs.stat(targetPath)
      return stat.isFile() ? [targetPath] : []
    } catch {
      return []
    }
  }

  // 支持目录末尾文件名通配符（以及单层目录通配）
  const dir = path.dirname(targetPath)
  const basePattern = path.basename(targetPath)
  const regex = wildcardToRegExp(basePattern)

  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    const matched = entries
      .filter((entry) => entry.isFile() && regex.test(entry.name))
      .map((entry) => path.join(dir, entry.name))
      .sort((a, b) => a.localeCompare(b))
    return matched
  } catch {
    return []
  }
}

/** 递归读取并内联展开 Include 指令 */
async function readConfigWithIncludes(
  filePath: string,
  sshDir: string,
  homeDir: string,
  visited: Set<string>
): Promise<string> {
  const resolved = path.resolve(filePath)
  if (visited.has(resolved)) return ''
  visited.add(resolved)

  let rawContent: string
  try {
    rawContent = await fs.readFile(resolved, 'utf8')
  } catch {
    return ''
  }

  const outLines: string[] = []
  const lines = rawContent.split(/\r?\n/)

  for (const rawLine of lines) {
    const directive = parseDirectiveLine(rawLine)
    if (directive && directive.key === 'include') {
      const patterns = splitArgs(directive.value)
      for (const pat of patterns) {
        const files = await resolveIncludePattern(pat, sshDir, homeDir)
        for (const incFile of files) {
          const nested = await readConfigWithIncludes(incFile, sshDir, homeDir, visited)
          if (nested) {
            outLines.push(nested)
          }
        }
      }
      continue
    }
    outLines.push(rawLine)
  }

  return outLines.join('\n')
}

/** 从 ~/.ssh/config 加载并解析所有具名 SSH 主机（支持 Include 递归展开） */
export async function loadSshConfigHosts(homeDir: string = os.homedir()): Promise<HostProfile[]> {
  const sshDir = path.join(homeDir, '.ssh')
  const configPath = path.join(sshDir, 'config')

  const expandedContent = await readConfigWithIncludes(
    configPath,
    sshDir,
    homeDir,
    new Set<string>()
  )
  if (!expandedContent.trim()) return []

  return parseSshConfigContent(expandedContent)
}
