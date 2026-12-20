import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { EditorFilePayload, FileEntry, LineEnding, ListDirResult } from '../shared/types.ts'
import { MSG } from '../shared/messages.ts'
import { assertSafeEntryName } from '../shared/path-utils.ts'
import { applyLineEnding, detectLineEnding, looksBinary } from '../shared/file-utils.ts'

const MAX_TAIL_INITIAL_LINES = 200
const MAX_TAIL_INITIAL_BYTES = 256 * 1024
const LOCAL_TAIL_POLL_INTERVAL_MS = 300

export function getLocalHome(): string {
  return os.homedir()
}

async function readDirectoryEntries(resolvedDir: string): Promise<FileEntry[]> {
  const dirents = await fs.promises.readdir(resolvedDir, { withFileTypes: true })
  const entries: FileEntry[] = []

  for (const dirent of dirents) {
    const entryPath = path.join(resolvedDir, dirent.name)
    const isSymlink = dirent.isSymbolicLink()
    try {
      const st = isSymlink
        ? await fs.promises.stat(entryPath).catch(() => fs.promises.lstat(entryPath))
        : await fs.promises.lstat(entryPath)
      entries.push({
        name: dirent.name,
        path: entryPath,
        isDirectory: st.isDirectory(),
        isSymlink: isSymlink || undefined,
        size: st.isDirectory() ? 0 : st.size,
        mtimeMs: st.mtimeMs,
        mode: st.mode
      })
    } catch {
      // 跳过无权限或读取期间已删除的条目
    }
  }

  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })

  return entries
}

export async function listLocalDir(dirPath?: string, fallbackToHome = false): Promise<ListDirResult> {
  const requested = dirPath?.trim()
  const target = requested ? path.resolve(requested) : getLocalHome()

  try {
    const st = await fs.promises.stat(target)
    if (!st.isDirectory()) {
      throw Object.assign(new Error(`Not a directory: ${target}`), { code: 'ENOTDIR' })
    }
    const entries = await readDirectoryEntries(target)
    return { path: target, entries }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    const home = getLocalHome()
    const isMissingOrNotDir = code === 'ENOENT' || code === 'ENOTDIR'
    if (fallbackToHome && isMissingOrNotDir && requested && path.resolve(home) !== target) {
      const entries = await readDirectoryEntries(home)
      return {
        path: home,
        entries,
        fallbackFrom: requested,
        notice: MSG.browser.fallbackNotice(requested)
      }
    }
    throw err
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.promises.lstat(targetPath)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return false
    throw err
  }
}

export async function mkdirLocal(parentPath: string, name: string): Promise<string> {
  const safeName = assertSafeEntryName(name)
  const target = path.join(path.resolve(parentPath), safeName)

  if (await pathExists(target)) {
    throw new Error(MSG.errors.alreadyExists(safeName))
  }

  try {
    await fs.promises.mkdir(target)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw new Error(MSG.errors.alreadyExists(safeName))
    }
    throw err
  }
  return target
}

export async function createFileLocal(parentPath: string, name: string): Promise<string> {
  const safeName = assertSafeEntryName(name)
  const target = path.join(path.resolve(parentPath), safeName)

  let handle: fs.promises.FileHandle | undefined
  try {
    handle = await fs.promises.open(target, 'wx')
    return target
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw new Error(MSG.errors.alreadyExists(safeName))
    }
    throw err
  } finally {
    if (handle) {
      await handle.close().catch(() => {})
    }
  }
}

export async function renameLocal(oldPath: string, newName: string): Promise<string> {
  const safeName = assertSafeEntryName(newName)
  const resolvedOld = path.resolve(oldPath)
  const target = path.join(path.dirname(resolvedOld), safeName)

  if (target === resolvedOld) {
    return target
  }

  let targetStat: fs.Stats | null = null
  try {
    targetStat = await fs.promises.lstat(target)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err
    }
  }

  if (targetStat) {
    // 兼容大小写不敏感文件系统（如 Windows/macOS）上的纯大小写重命名
    const oldStat = await fs.promises.lstat(resolvedOld)
    const isSameInode =
      oldStat.dev === targetStat.dev &&
      oldStat.ino === targetStat.ino &&
      resolvedOld.toLowerCase() === target.toLowerCase()
    if (!isSameInode) {
      throw new Error(MSG.errors.alreadyExists(safeName))
    }
  }

  await fs.promises.rename(resolvedOld, target)
  return target
}

function resolveLocalPath(input: string): string {
  const trimmed = input.trim()
  if (process.platform === 'win32' && /^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed}\\`
  }
  return path.resolve(trimmed)
}

export async function deleteLocal(paths: string[]): Promise<number> {
  let deleted = 0
  for (const p of paths) {
    if (!p || !p.trim()) {
      throw new Error(MSG.errors.emptyLocalDeletePath)
    }
    const resolved = resolveLocalPath(p)
    const root = path.parse(resolved).root
    if (resolved === root) {
      throw new Error(MSG.errors.deleteLocalRootForbidden(resolved))
    }
    await fs.promises.rm(resolved, { recursive: true, force: false })
    deleted += 1
  }
  return deleted
}

export async function readLocalText(filePath: string, maxKB: number): Promise<EditorFilePayload> {
  const resolved = path.resolve(filePath)
  const st = await fs.promises.stat(resolved)
  const maxBytes = maxKB * 1024

  if (st.size > maxBytes) {
    throw new Error(MSG.editor.tooLarge(Math.ceil(st.size / 1024), maxKB))
  }

  const buffer = await fs.promises.readFile(resolved)
  if (buffer.length > maxBytes) {
    throw new Error(MSG.editor.tooLarge(Math.ceil(buffer.length / 1024), maxKB))
  }

  if (looksBinary(buffer)) {
    throw new Error(MSG.editor.binaryRejected)
  }

  const content = buffer.toString('utf8')
  const lineEnding = detectLineEnding(content)
  const contentHash = crypto.createHash('sha256').update(buffer).digest('hex')

  return {
    side: 'local',
    path: resolved,
    name: path.basename(resolved),
    content,
    size: buffer.length,
    lineEnding,
    contentHash
  }
}

async function verifyLocalTargetVersion(
  resolved: string,
  expectedHash: string,
  maxCheckKB: number,
  stage: 'editing' | 'saving'
): Promise<void> {
  let st: fs.Stats
  try {
    st = await fs.promises.stat(resolved)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new Error(MSG.errors.editorConflictDeleted(false, stage))
    }
    throw err
  }
  const maxCheckBytes = maxCheckKB * 1024
  if (st.size > maxCheckBytes) {
    throw new Error(MSG.errors.editorConflictTooLarge(false))
  }
  let currentBuf: Buffer
  try {
    currentBuf = await fs.promises.readFile(resolved)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new Error(MSG.errors.editorConflictDeleted(false, stage))
    }
    throw err
  }
  const currentHash = crypto.createHash('sha256').update(currentBuf).digest('hex')
  if (currentHash !== expectedHash) {
    throw new Error(MSG.errors.editorConflictModified(false, stage))
  }
}

async function assertLocalTargetAbsent(resolved: string): Promise<void> {
  try {
    await fs.promises.lstat(resolved)
    throw new Error(MSG.errors.editorConflictRecreated(false))
  } catch (err) {
    if ((err as Error)?.message?.startsWith('EDITOR_CONFLICT:')) throw err
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return
    throw err
  }
}

async function writeExclusiveFile(targetPath: string, buffer: Buffer): Promise<void> {
  // R9-02 & R10-02 & R11-03 & R12-01：open('wx') 成功后记录文件标识（dev/ino），
  // 失败清理前核对路径是否仍指向当前句柄创建的文件，避免误删写入失败瞬间被外部替换的新文件
  const fh = await fs.promises.open(targetPath, 'wx', 0o600)
  const createdStat = await fh.stat().catch(() => null)
  try {
    try {
      await fh.writeFile(buffer)
    } catch (writeErr) {
      await fh.close().catch(() => undefined)
      throw writeErr
    }
    await fh.close()
  } catch (err) {
    let stillOwned = true
    if (createdStat) {
      const currentStat = await fs.promises.lstat(targetPath).catch(() => null)
      stillOwned =
        currentStat !== null && currentStat.dev === createdStat.dev && currentStat.ino === createdStat.ino
    }
    if (stillOwned) {
      await fs.promises.rm(targetPath, { force: true }).catch(() => undefined)
    }
    throw err
  }
}

export async function writeLocalText(
  filePath: string,
  content: string,
  lineEnding: LineEnding,
  options?: { expectedHash?: string; force?: boolean; recreate?: boolean; maxCheckKB?: number }
): Promise<{ size: number; contentHash: string }> {
  const resolved = path.resolve(filePath)
  const maxCheckKB = options?.maxCheckKB ?? 4096
  const isRecreate = Boolean(options?.recreate && !options?.force)

  if (isRecreate) {
    await assertLocalTargetAbsent(resolved)
  } else if (options?.expectedHash && !options.force) {
    await verifyLocalTargetVersion(resolved, options.expectedHash, maxCheckKB, 'editing')
  }

  const normalized = applyLineEnding(content, lineEnding)
  const buffer = Buffer.from(normalized, 'utf8')
  const contentHash = crypto.createHash('sha256').update(buffer).digest('hex')
  const dir = path.dirname(resolved)
  const base = path.basename(resolved)
  const tmpPath = path.join(dir, `.${base}.orca-edit.${crypto.randomBytes(4).toString('hex')}.tmp`)
  let tmpOwned = false
  try {
    await writeExclusiveFile(tmpPath, buffer)
    tmpOwned = true

    if (isRecreate) {
      // R10-01：重新创建模式优先用 link 原子防覆盖（目标若已恢复则由 OS 返回 EEXIST）
      try {
        await fs.promises.link(tmpPath, resolved)
      } catch (linkErr) {
        const code = (linkErr as NodeJS.ErrnoException)?.code
        if (code === 'EEXIST') {
          throw new Error(MSG.errors.editorConflictRecreated(false))
        }
        // R11-01：文件系统不支持硬链接时，降级仍使用 open('wx') 排他创建，杜绝 rename 竞态覆盖
        if (code === 'EPERM' || code === 'EXDEV' || code === 'ENOTSUP' || code === 'EOPNOTSUPP') {
          try {
            await writeExclusiveFile(resolved, buffer)
          } catch (wxErr) {
            if ((wxErr as NodeJS.ErrnoException)?.code === 'EEXIST') {
              throw new Error(MSG.errors.editorConflictRecreated(false))
            }
            throw wxErr
          }
          await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
          tmpOwned = false
          return { size: buffer.length, contentHash }
        }
        throw linkErr
      }
      await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
      tmpOwned = false
    } else {
      // R8-02：提交替换前再次检查原文件版本，缩小并发修改或删除的竞态窗口
      if (options?.expectedHash && !options.force) {
        await verifyLocalTargetVersion(resolved, options.expectedHash, maxCheckKB, 'saving')
      }
      await fs.promises.rename(tmpPath, resolved)
      tmpOwned = false
    }
  } catch (err) {
    if (tmpOwned) {
      await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
    }
    throw err
  }
  return { size: buffer.length, contentHash }
}

async function readRange(filePath: string, start: number, length: number): Promise<Buffer> {
  if (length <= 0) return Buffer.alloc(0)
  const handle = await fs.promises.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(length)
    let totalRead = 0
    while (totalRead < length) {
      const { bytesRead } = await handle.read(buf, totalRead, length - totalRead, start + totalRead)
      if (bytesRead === 0) break
      totalRead += bytesRead
    }
    return totalRead === length ? buf : buf.subarray(0, totalRead)
  } finally {
    await handle.close().catch(() => {})
  }
}

export async function startLocalTail(
  filePath: string,
  onLines: (lines: string[]) => void,
  onEnd: (reason?: string) => void
): Promise<{ initialLines: string[]; stop: () => void }> {
  const resolved = path.resolve(filePath)
  const initialStat = await fs.promises.stat(resolved)

  let offset = initialStat.size
  const readStart = Math.max(0, initialStat.size - MAX_TAIL_INITIAL_BYTES)
  const initialBuf = await readRange(resolved, readStart, initialStat.size - readStart)
  const initialText = initialBuf.toString('utf8')

  let remainder = ''
  let initialLines: string[] = []
  if (initialText.length > 0) {
    const endsWithNewline = initialText.endsWith('\n')
    const rawLines = initialText.split(/\r?\n/)
    if (endsWithNewline) {
      rawLines.pop()
    } else {
      remainder = rawLines.pop() ?? ''
    }
    // 如果从文件中间开始截取，丢弃可能不完整的首行
    if (readStart > 0 && rawLines.length > 0) {
      rawLines.shift()
    }
    initialLines = rawLines.slice(-MAX_TAIL_INITIAL_LINES)
  }

  let stopped = false
  let reading = false
  let pendingRead = false
  let watcher: fs.FSWatcher | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null

  const cleanup = () => {
    if (stopped) return
    stopped = true
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (watcher) {
      try {
        watcher.close()
      } catch {
        // 忽略关闭 watcher 异常
      }
      watcher = null
    }
  }

  const MAX_DELTA_READ_BYTES = 2 * 1024 * 1024
  const decoder = new StringDecoder('utf8')

  const readDelta = async () => {
    if (stopped) return
    if (reading) {
      pendingRead = true
      return
    }
    reading = true
    try {
      do {
        pendingRead = false
        if (stopped) break

        let st: fs.Stats
        try {
          st = await fs.promises.stat(resolved)
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code
          cleanup()
          onEnd(code === 'ENOENT' ? MSG.errors.localFileDeletedOrMoved : (err as Error)?.message)
          break
        }

        if (st.size < offset) {
          // 文件被截断（如日志轮转）
          offset = 0
          remainder = ''
        }

        if (st.size > offset) {
          const delta = st.size - offset
          if (delta > MAX_DELTA_READ_BYTES) {
            offset = st.size - MAX_DELTA_READ_BYTES
            remainder = ''
          }
          const chunk = await readRange(resolved, offset, st.size - offset)
          offset += chunk.length
          if (chunk.length > 0 && !stopped) {
            const combined = remainder + decoder.write(chunk)
            const parts = combined.split(/\r?\n/)
            remainder = parts.pop() ?? ''
            if (parts.length > 0) {
              onLines(parts)
            }
          }
        }
      } while (pendingRead && !stopped)
    } catch (err) {
      cleanup()
      onEnd(err instanceof Error ? err.message : String(err))
    } finally {
      reading = false
    }
  }

  try {
    watcher = fs.watch(resolved, () => {
      void readDelta()
    })
    watcher.on('error', () => {
      // 某些平台下文件被替换/删除可能触发 watcher error，由 readDelta 的 stat 检查兜底
      void readDelta()
    })
  } catch {
    // 若平台或文件系统不支持 fs.watch，仅依靠轮询兜底
    watcher = null
  }

  pollTimer = setInterval(() => {
    void readDelta()
  }, LOCAL_TAIL_POLL_INTERVAL_MS)
  pollTimer.unref?.()

  return {
    initialLines,
    stop: cleanup
  }
}
