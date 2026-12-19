import path from 'node:path'
import { MSG } from './messages.ts'

export const PART_SUFFIX = '.orca-sftp.part'

/** 规范化 POSIX 路径（用于远程 SFTP 路径） */
export function posixNormalize(input: string): string {
  const cleaned = input.replace(/\\/g, '/').trim()
  if (!cleaned) return '/'
  const parts = cleaned.split('/')
  const out: string[] = []
  const isAbs = cleaned.startsWith('/')
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop()
      } else if (!isAbs) {
        out.push('..')
      }
    } else {
      out.push(part)
    }
  }
  const joined = out.join('/')
  return isAbs ? `/${joined}` : joined || '.'
}

export function posixJoin(base: string, ...segments: string[]): string {
  if (segments.length === 0) return posixNormalize(base)
  const combined = [base, ...segments].filter(Boolean).join('/')
  return posixNormalize(combined)
}

export function posixBasename(p: string): string {
  const norm = posixNormalize(p)
  if (norm === '/') return '/'
  const trimmed = norm.endsWith('/') ? norm.slice(0, -1) : norm
  const idx = trimmed.lastIndexOf('/')
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

export function posixDirname(p: string): string {
  const norm = posixNormalize(p)
  if (norm === '/') return '/'
  const trimmed = norm.endsWith('/') ? norm.slice(0, -1) : norm
  const idx = trimmed.lastIndexOf('/')
  if (idx < 0) return '.'
  if (idx === 0) return '/'
  return trimmed.slice(0, idx)
}

/** 校验单个文件名（禁止路径分隔符、.. 与空字符） */
export function assertSafeEntryName(name: string): string {
  const trimmed = name.trim()
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0')
  ) {
    throw new Error(MSG.errors.pathTraversal(name))
  }
  return trimmed
}

const WINDOWS_ILLEGAL_CHARS = /[:*?"<>|]/
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i

/**
 * 校验并拼接本地下载目标路径，严格阻止任何路径穿越逃逸 targetDir 及 Windows 非法文件名。
 */
export function resolveSafeLocalTarget(targetDir: string, relativeParts: string[]): string {
  const resolvedBase = path.resolve(targetDir)
  for (const seg of relativeParts) {
    assertSafeEntryName(seg)
    if (process.platform === 'win32') {
      if (WINDOWS_ILLEGAL_CHARS.test(seg) || seg.endsWith('.') || seg.endsWith(' ') || WINDOWS_RESERVED_NAMES.test(seg)) {
        throw new Error(`文件名包含 Windows 不支持的字符或保留设备名：${seg}`)
      }
    }
  }
  const resolvedTarget = path.resolve(resolvedBase, ...relativeParts)
  const rel = path.relative(resolvedBase, resolvedTarget)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(MSG.errors.pathTraversal(relativeParts.join('/')))
  }
  return resolvedTarget
}

/** 校验并拼接远程 POSIX 相对路径，严格阻止路径穿越 */
export function resolveSafePosixTarget(targetDir: string, relativeParts: string[]): string {
  const base = posixNormalize(targetDir)
  for (const seg of relativeParts) {
    assertSafeEntryName(seg)
  }
  return posixJoin(base, ...relativeParts)
}

/** 生成不与已有集合冲突的新文件名（如 file.txt -> file (1).txt） */
export function suggestNonConflictingName(name: string, existingNames: ReadonlySet<string>): string {
  if (!existingNames.has(name)) return name
  const dotIdx = name.lastIndexOf('.')
  const hasExt = dotIdx > 0 && dotIdx < name.length - 1
  const stem = hasExt ? name.slice(0, dotIdx) : name
  const ext = hasExt ? name.slice(dotIdx) : ''
  for (let i = 1; i < 10000; i += 1) {
    const candidate = `${stem} (${i})${ext}`
    if (!existingNames.has(candidate)) return candidate
  }
  return `${stem}-${Date.now()}${ext}`
}

/** 生成不冲突的 .bak 备份文件名（如 file.txt.bak, file.txt.bak.1） */
export function suggestBackupName(name: string, existingNames: ReadonlySet<string>): string {
  const first = `${name}.bak`
  if (!existingNames.has(first)) return first
  for (let i = 1; i < 10000; i += 1) {
    const candidate = `${name}.bak.${i}`
    if (!existingNames.has(candidate)) return candidate
  }
  return `${name}.bak.${Date.now()}`
}

/** POSIX shell 单引号安全转义（用于远程 tail -f 命令） */
export function shellQuotePosix(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`
}
