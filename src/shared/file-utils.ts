import type { LineEnding } from './types.ts'
import { MSG } from './messages.ts'

/** 检测缓冲区是否疑似二进制内容（包含 NUL 字节或高比例不可打印控制字符） */
export function looksBinary(buffer: Uint8Array): boolean {
  const sampleLen = Math.min(buffer.length, 8192)
  if (sampleLen === 0) return false
  let suspicious = 0
  for (let i = 0; i < sampleLen; i += 1) {
    const byte = buffer[i]
    if (byte === 0) return true
    if (byte < 7 || (byte > 14 && byte < 32 && byte !== 27)) {
      suspicious += 1
    }
  }
  return suspicious / sampleLen > 0.1
}

/** 检测文本换行符风格 */
export function detectLineEnding(text: string): LineEnding {
  return text.includes('\r\n') ? 'crlf' : 'lf'
}

/** 按指定换行符风格规范化文本 */
export function applyLineEnding(text: string, lineEnding: LineEnding): string {
  const normalized = text.replace(/\r\n/g, '\n')
  return lineEnding === 'crlf' ? normalized.replace(/\n/g, '\r\n') : normalized
}

/** 格式化文件权限为 4 位或 3 位八进制字符串（如 0755 -> 755） */
export function formatModeOctal(mode?: number): string {
  if (typeof mode !== 'number' || Number.isNaN(mode)) return '-'
  return (mode & 0o7777).toString(8).padStart(3, '0')
}

/** 解析用户输入的八进制权限字符串 */
export function parseOctalMode(input: string): number {
  const cleaned = input.trim()
  if (!/^[0-7]{3,4}$/.test(cleaned)) {
    throw new Error(MSG.errors.invalidMode)
  }
  return Number.parseInt(cleaned, 8)
}

/** 格式化字节数为人类可读字符串 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`
}

export interface PathBreadcrumbSegment {
  label: string
  path: string
}

/**
 * 将本地（Windows 盘符 / UNC / POSIX）或远程 POSIX 路径拆分为可点击的面包屑段（纯前端安全，无 Node 依赖）
 */
export function buildPathBreadcrumbs(rawPath: string, side: 'local' | 'remote'): PathBreadcrumbSegment[] {
  const trimmed = rawPath.trim()
  if (!trimmed) return []

  if (side === 'local') {
    const driveMatch = /^([a-zA-Z]:)(?:[\\/]+(.*))?$/.exec(trimmed)
    if (driveMatch) {
      const drive = driveMatch[1]
      const rest = driveMatch[2] ?? ''
      const segments: PathBreadcrumbSegment[] = [{ label: drive, path: `${drive}\\` }]
      const parts = rest.split(/[\\/]+/).filter(Boolean)
      let acc = `${drive}\\`
      for (let i = 0; i < parts.length; i += 1) {
        acc = i === 0 ? `${drive}\\${parts[i]}` : `${acc}\\${parts[i]}`
        segments.push({ label: parts[i], path: acc })
      }
      return segments
    }

    const uncMatch = /^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/.exec(trimmed)
    if (uncMatch) {
      const root = `\\\\${uncMatch[1]}\\${uncMatch[2]}`
      const rest = uncMatch[3] ?? ''
      const segments: PathBreadcrumbSegment[] = [{ label: root, path: root }]
      const parts = rest.split(/[\\/]+/).filter(Boolean)
      let acc = root
      for (const part of parts) {
        acc = `${acc}\\${part}`
        segments.push({ label: part, path: acc })
      }
      return segments
    }
  }

  // POSIX 路径（远程 SFTP 或本地 Linux/macOS）
  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  const segments: PathBreadcrumbSegment[] = [{ label: '/', path: '/' }]
  let acc = ''
  for (const part of parts) {
    acc = `${acc}/${part}`
    segments.push({ label: part, path: acc })
  }
  return segments
}
