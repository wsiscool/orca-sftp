import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export interface VerifyKnownHostParams {
  hostname: string
  port: number
  algorithm: string
  publicKey: Buffer
  knownHostsPath?: string
  hostKeyAlias?: string
  ignoreHostKeyMismatch?: boolean
}

export interface VerifyKnownHostResult {
  status: 'match' | 'unknown' | 'mismatch' | 'ignored'
  fingerprint: string
  previousFingerprint?: string
  knownHostsPath: string
  hostKeyTarget: string
}

interface ParsedKnownHostLine {
  raw: string
  marker?: '@revoked' | '@cert-authority'
  hostsToken: string
  algorithm: string
  keyBase64: string
  keyBuffer: Buffer
  rest: string
}

function resolveKnownHostsPath(customPath?: string): string {
  const home = os.homedir()
  if (!customPath || !customPath.trim()) {
    return path.join(home, '.ssh', 'known_hosts')
  }
  const firstPath = customPath.trim().split(/\s+/)[0]
  if (firstPath === '~') return home
  if (firstPath.startsWith('~/') || firstPath.startsWith('~\\')) {
    return path.join(home, firstPath.slice(2))
  }
  return path.resolve(firstPath)
}

/** 格式化 known_hosts 主机目标标识（标准 host / [host]:port / hostKeyAlias） */
export function formatKnownHostTarget(
  hostname: string,
  port: number,
  hostKeyAlias?: string
): string {
  const alias = hostKeyAlias?.trim()
  if (alias) {
    return alias.toLowerCase()
  }
  const normalizedHost = hostname.trim().toLowerCase()
  if (port === 22) {
    return normalizedHost
  }
  return `[${normalizedHost}]:${port}`
}

/** 计算 OpenSSH 标准 SHA256 公钥指纹（SHA256:<base64-no-padding>） */
export function computeSha256Fingerprint(keyBuffer: Buffer): string {
  const digest = crypto.createHash('sha256').update(keyBuffer).digest('base64')
  return `SHA256:${digest.replace(/=+$/, '')}`
}

/** 校验 OpenSSH hashed known_hosts 条目（|1|<base64-salt>|<base64-hmac-sha1>） */
function matchesHashedHostToken(token: string, target: string): boolean {
  const parts = token.split('|')
  // 格式: ["", "1", saltBase64, hashBase64]
  if (parts.length !== 4 || parts[0] !== '' || parts[1] !== '1') {
    return false
  }
  try {
    const salt = Buffer.from(parts[2], 'base64')
    const expectedHash = Buffer.from(parts[3], 'base64')
    if (salt.length === 0 || expectedHash.length === 0) return false
    const actualHash = crypto.createHmac('sha1', salt).update(target).digest()
    if (actualHash.length !== expectedHash.length) return false
    return crypto.timingSafeEqual(actualHash, expectedHash)
  } catch {
    return false
  }
}

/** 通配符匹配单个非 hashed host token */
function matchesPlainHostToken(token: string, target: string): boolean {
  const normToken = token.toLowerCase()
  if (!normToken.includes('*') && !normToken.includes('?')) {
    return normToken === target
  }
  const escaped = normToken.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(`^${escaped.replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
  return regex.test(target)
}

/** 检查 known_hosts 中逗号分隔的 host 字段是否匹配目标 */
function matchesHostList(hostsToken: string, target: string): boolean {
  const items = hostsToken.split(',').filter(Boolean)
  let matched = false
  for (const item of items) {
    if (item.startsWith('!')) {
      const neg = item.slice(1)
      if (neg && matchesPlainHostToken(neg, target)) {
        return false
      }
    } else if (item.startsWith('|1|')) {
      if (matchesHashedHostToken(item, target)) {
        matched = true
      }
    } else if (matchesPlainHostToken(item, target)) {
      matched = true
    }
  }
  return matched
}

/** 解析单行 known_hosts */
function parseKnownHostLine(rawLine: string): ParsedKnownHostLine | null {
  const trimmed = rawLine.trim()
  if (!trimmed || trimmed.startsWith('#')) return null

  const tokens = trimmed.split(/\s+/)
  let idx = 0
  let marker: '@revoked' | '@cert-authority' | undefined

  if (tokens[0] === '@revoked' || tokens[0] === '@cert-authority') {
    marker = tokens[0]
    idx = 1
  }

  if (tokens.length < idx + 3) return null

  const hostsToken = tokens[idx]
  const algorithm = tokens[idx + 1]
  const keyBase64 = tokens[idx + 2]
  const rest = tokens.slice(idx + 3).join(' ')

  if (!hostsToken || !algorithm || !keyBase64) return null

  try {
    const keyBuffer = Buffer.from(keyBase64, 'base64')
    if (keyBuffer.length === 0) return null
    return {
      raw: rawLine,
      marker,
      hostsToken,
      algorithm,
      keyBase64,
      keyBuffer,
      rest
    }
  } catch {
    return null
  }
}

/** 校验远程主机公钥指纹 */
export async function verifyKnownHostKey(
  params: VerifyKnownHostParams
): Promise<VerifyKnownHostResult> {
  const hostKeyTarget = formatKnownHostTarget(params.hostname, params.port, params.hostKeyAlias)
  const fingerprint = computeSha256Fingerprint(params.publicKey)
  const knownHostsPath = resolveKnownHostsPath(params.knownHostsPath)

  // 单连接级“现场同 IP 换机模式”：跳过指纹冲突拦截且不污染 known_hosts
  if (params.ignoreHostKeyMismatch) {
    return {
      status: 'ignored',
      fingerprint,
      knownHostsPath,
      hostKeyTarget
    }
  }

  let content = ''
  try {
    content = await fs.readFile(knownHostsPath, 'utf8')
  } catch {
    return {
      status: 'unknown',
      fingerprint,
      knownHostsPath,
      hostKeyTarget
    }
  }

  let hasHostEntry = false
  let matched = false
  let sameAlgPreviousFingerprint: string | undefined
  let anyPreviousFingerprint: string | undefined

  const lines = content.split(/\r?\n/)
  for (const rawLine of lines) {
    const parsed = parseKnownHostLine(rawLine)
    if (!parsed) continue
    if (parsed.marker === '@cert-authority') continue
    if (!matchesHostList(parsed.hostsToken, hostKeyTarget)) continue

    if (parsed.marker === '@revoked') {
      if (parsed.keyBuffer.equals(params.publicKey)) {
        return {
          status: 'mismatch',
          fingerprint,
          previousFingerprint: computeSha256Fingerprint(parsed.keyBuffer),
          knownHostsPath,
          hostKeyTarget
        }
      }
      continue
    }

    hasHostEntry = true
    if (parsed.keyBuffer.equals(params.publicKey)) {
      matched = true
    } else {
      const prevFp = computeSha256Fingerprint(parsed.keyBuffer)
      if (!anyPreviousFingerprint) {
        anyPreviousFingerprint = prevFp
      }
      if (parsed.algorithm === params.algorithm && !sameAlgPreviousFingerprint) {
        sameAlgPreviousFingerprint = prevFp
      }
    }
  }

  if (matched) {
    return {
      status: 'match',
      fingerprint,
      knownHostsPath,
      hostKeyTarget
    }
  }

  if (hasHostEntry) {
    return {
      status: 'mismatch',
      fingerprint,
      previousFingerprint: sameAlgPreviousFingerprint || anyPreviousFingerprint,
      knownHostsPath,
      hostKeyTarget
    }
  }

  return {
    status: 'unknown',
    fingerprint,
    knownHostsPath,
    hostKeyTarget
  }
}

/** 信任并追加写入主机公钥到 known_hosts */
export async function trustKnownHostKey(
  knownHostsPath: string,
  hostKeyTarget: string,
  algorithm: string,
  publicKeyBase64: string
): Promise<void> {
  const resolved = resolveKnownHostsPath(knownHostsPath)
  await fs.mkdir(path.dirname(resolved), { recursive: true })

  let existing = ''
  try {
    existing = await fs.readFile(resolved, 'utf8')
  } catch {
    // 文件不存在，稍后创建
  }

  const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
  const entry = `${hostKeyTarget} ${algorithm} ${publicKeyBase64}\n`
  await fs.appendFile(resolved, `${prefix}${entry}`, 'utf8')
}

/** 移除目标主机的所有旧记录（含标准、逗号多主机名与 hashed 条目），再写入新指纹 */
export async function replaceKnownHostKey(
  knownHostsPath: string,
  hostKeyTarget: string,
  algorithm: string,
  publicKeyBase64: string
): Promise<void> {
  const resolved = resolveKnownHostsPath(knownHostsPath)
  await fs.mkdir(path.dirname(resolved), { recursive: true })

  let existing = ''
  try {
    existing = await fs.readFile(resolved, 'utf8')
  } catch {
    // 文件不存在
  }

  const normalizedTarget = hostKeyTarget.trim().toLowerCase()
  const lines = existing ? existing.split(/\r?\n/) : []
  // 移除末尾因 split 产生的多余空字符串
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }

  const keptLines: string[] = []
  for (const rawLine of lines) {
    const parsed = parseKnownHostLine(rawLine)
    if (!parsed || parsed.marker === '@cert-authority' || parsed.marker === '@revoked') {
      keptLines.push(rawLine)
      continue
    }

    if (!matchesHostList(parsed.hostsToken, normalizedTarget)) {
      keptLines.push(rawLine)
      continue
    }

    // 处理逗号多主机名条目：只剔除精确匹配目标的非通配符/hashed token，保留其他主机名与通配符
    const hostItems = parsed.hostsToken.split(',').filter(Boolean)
    const remaining = hostItems.filter((item) => {
      if (item.startsWith('!')) return true
      if (item.includes('*') || item.includes('?')) return true
      if (item.startsWith('|1|')) return !matchesHashedHostToken(item, normalizedTarget)
      return !matchesPlainHostToken(item, normalizedTarget)
    })
    const hasPositiveRemaining = remaining.some((item) => !item.startsWith('!'))
    if (hasPositiveRemaining) {
      const prefix = parsed.marker ? `${parsed.marker} ` : ''
      const suffix = parsed.rest ? ` ${parsed.rest}` : ''
      keptLines.push(`${prefix}${remaining.join(',')} ${parsed.algorithm} ${parsed.keyBase64}${suffix}`)
    }
  }

  keptLines.push(`${normalizedTarget} ${algorithm} ${publicKeyBase64}`)
  const tmpPath = `${resolved}.${crypto.randomBytes(6).toString('hex')}.tmp`
  await fs.writeFile(tmpPath, `${keptLines.join('\n')}\n`, {
    encoding: 'utf8',
    ...(process.platform !== 'win32' ? { mode: 0o600 } : {})
  })
  await fs.rename(tmpPath, resolved)
}
