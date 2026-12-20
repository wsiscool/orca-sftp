import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type {
  ConflictResolution,
  FileEntry,
  TransferConflict,
  TransferDirection,
  TransferItemSnapshot,
  TransferPhase,
  TransferSnapshot,
  TransferStatus
} from '../shared/types.ts'
import { MSG } from '../shared/messages.ts'
import {
  PART_SUFFIX,
  posixBasename,
  posixDirname,
  posixJoin,
  posixNormalize,
  resolveSafeLocalTarget,
  resolveSafePosixTarget,
  suggestBackupName,
  suggestNonConflictingName
} from '../shared/path-utils.ts'

export interface RemoteTransferAdapter {
  listDir(remotePath: string): Promise<FileEntry[]>
  stat(remotePath: string): Promise<FileEntry>
  exists(remotePath: string): Promise<boolean>
  mkdir(remotePath: string): Promise<void>
  renameRaw(oldPath: string, newPath: string): Promise<void>
  deleteFile(remotePath: string): Promise<void>
  createReadStream(remotePath: string, options?: { start?: number }): Readable
  createWriteStream(
    remotePath: string,
    options?: { flags?: string; start?: number }
  ): Writable
}

export interface TransferManagerOptions {
  maxConcurrent?: number
  onSnapshot?: (snap: TransferSnapshot) => void
  onQueueComplete?: (okCount: number, errorCount: number, skippedCount: number) => void
  resolveAdapter?: (hostId: string) => RemoteTransferAdapter
}

export interface CheckConflictsParams {
  direction: TransferDirection
  adapter: RemoteTransferAdapter
  sourcePaths: string[]
  targetDir: string
}

export interface EnqueueTransferParams {
  direction: TransferDirection
  hostId: string
  hostName: string
  adapter: RemoteTransferAdapter
  sourcePaths: string[]
  targetDir: string
  conflictResolution?: ConflictResolution
}

interface ExpandedItem {
  sourcePath: string
  targetPath: string
  fileName: string
  totalBytes: number
  error?: string
}

interface ActiveTransferControl {
  intent: 'pause' | 'cancel' | null
  pause: () => void
  cancel: () => void
}

interface PartOwnershipMeta {
  taskId: string
  direction: TransferDirection
  hostId: string
  sourcePath: string
  totalBytes: number
  sourceMtimeMs: number
}

interface InternalTransferTask {
  id: string
  direction: TransferDirection
  hostId: string
  hostName: string
  adapter: RemoteTransferAdapter
  sourcePath: string
  sourceMtimeMs: number
  targetPath: string
  fileName: string
  totalBytes: number
  transferredBytes: number
  speedBps: number
  etaSeconds: number | null
  status: TransferStatus
  phase?: TransferPhase
  verifiedBytes: number
  verifyTotalBytes: number
  error?: string
  createdAt: number
  conflictResolution: ConflictResolution
  hasWrittenPart: boolean
  control: ActiveTransferControl | null
}

function makeTargetLockKey(direction: TransferDirection, hostId: string, targetPath: string): string {
  if (direction === 'upload') {
    return `upload:${hostId}:${posixNormalize(targetPath)}`
  }
  const resolved = path.resolve(targetPath)
  const norm = process.platform === 'win32' ? resolved.toLowerCase() : resolved
  return `download:local:${norm}`
}

const SNAPSHOT_THROTTLE_MS = 120
const SPEED_SAMPLE_MIN_MS = 150

function isPosixPathUnsafeName(name: string): boolean {
  return !name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0')
}

async function localStatSafe(targetPath: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.stat(targetPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null
    throw err
  }
}

async function listLocalNames(dirPath: string): Promise<Set<string>> {
  try {
    const names = await fs.promises.readdir(dirPath)
    return new Set(names)
  } catch {
    return new Set()
  }
}

async function listRemoteNames(adapter: RemoteTransferAdapter, dirPath: string): Promise<Set<string>> {
  try {
    const entries = await adapter.listDir(dirPath)
    return new Set(entries.map((e) => e.name))
  } catch {
    return new Set()
  }
}

async function ensureRemoteDir(adapter: RemoteTransferAdapter, dirPath: string): Promise<void> {
  if (!dirPath || dirPath === '/' || dirPath === '.') return
  if (await adapter.exists(dirPath)) return
  const parent = posixDirname(dirPath)
  if (parent !== dirPath && parent !== '/' && parent !== '.') {
    await ensureRemoteDir(adapter, parent)
  }
  try {
    await adapter.mkdir(dirPath)
  } catch (err) {
    // 并发创建同目录时可能已存在
    if (!(await adapter.exists(dirPath))) {
      throw err
    }
  }
}

async function removeLocalFileQuiet(filePath: string): Promise<void> {
  try {
    await fs.promises.rm(filePath, { force: true })
  } catch {
    // 忽略清理失败
  }
}

async function removeRemoteFileQuiet(adapter: RemoteTransferAdapter, filePath: string): Promise<void> {
  try {
    await adapter.deleteFile(filePath)
  } catch {
    // 忽略清理失败
  }
}

async function expandLocalSources(sourcePaths: string[], targetDir: string): Promise<ExpandedItem[]> {
  const results: ExpandedItem[] = []

  const walk = async (localPath: string, relativeParts: string[]) => {
    const st = await fs.promises.stat(localPath)
    if (st.isDirectory()) {
      const dirents = await fs.promises.readdir(localPath, { withFileTypes: true })
      for (const dirent of dirents) {
        const childLocal = path.join(localPath, dirent.name)
        await walk(childLocal, [...relativeParts, dirent.name])
      }
      return
    }
    try {
      const targetPath = resolveSafePosixTarget(targetDir, relativeParts)
      results.push({
        sourcePath: path.resolve(localPath),
        targetPath,
        fileName: relativeParts[relativeParts.length - 1],
        totalBytes: st.size
      })
    } catch (err) {
      results.push({
        sourcePath: path.resolve(localPath),
        targetPath: targetDir,
        fileName: relativeParts[relativeParts.length - 1] ?? path.basename(localPath),
        totalBytes: st.size,
        error: (err as Error).message
      })
    }
  }

  for (const src of sourcePaths) {
    const resolved = path.resolve(src)
    const baseName = path.basename(resolved)
    await walk(resolved, [baseName])
  }

  return results
}

async function expandRemoteSources(
  adapter: RemoteTransferAdapter,
  sourcePaths: string[],
  targetDir: string
): Promise<ExpandedItem[]> {
  const results: ExpandedItem[] = []

  const walk = async (remotePath: string, relativeParts: string[]) => {
    // 任何层级的非法条目名都立即拦截，不继续向下展开
    try {
      resolveSafeLocalTarget(targetDir, relativeParts)
    } catch (err) {
      results.push({
        sourcePath: remotePath,
        targetPath: path.resolve(targetDir),
        fileName: relativeParts[relativeParts.length - 1] ?? remotePath,
        totalBytes: 0,
        error: (err as Error).message
      })
      return
    }

    const st = await adapter.stat(remotePath)
    if (st.isDirectory) {
      const entries = await adapter.listDir(remotePath)
      for (const entry of entries) {
        const nextParts = [...relativeParts, entry.name]
        if (isPosixPathUnsafeName(entry.name)) {
          try {
            resolveSafeLocalTarget(targetDir, nextParts)
          } catch (err) {
            results.push({
              sourcePath: entry.path || `${remotePath}/${entry.name}`,
              targetPath: path.resolve(targetDir),
              fileName: entry.name,
              totalBytes: entry.size ?? 0,
              error: (err as Error).message
            })
            continue
          }
        }
        const childRemote = entry.path || posixJoin(remotePath, entry.name)
        await walk(childRemote, nextParts)
      }
      return
    }

    try {
      const targetPath = resolveSafeLocalTarget(targetDir, relativeParts)
      results.push({
        sourcePath: remotePath,
        targetPath,
        fileName: relativeParts[relativeParts.length - 1],
        totalBytes: st.size
      })
    } catch (err) {
      results.push({
        sourcePath: remotePath,
        targetPath: path.resolve(targetDir),
        fileName: relativeParts[relativeParts.length - 1] ?? posixBasename(remotePath),
        totalBytes: st.size,
        error: (err as Error).message
      })
    }
  }

  for (const src of sourcePaths) {
    // 保留原始末段名称以便检测显式传入的 '..' 或非法路径
    const rawTrimmed = src.replace(/\/+$/, '')
    const lastSlash = rawTrimmed.lastIndexOf('/')
    const rawBase = lastSlash >= 0 ? rawTrimmed.slice(lastSlash + 1) : rawTrimmed
    await walk(src, [rawBase])
  }

  return results
}

export class TransferManager {
  private maxConcurrent: number
  private readonly onSnapshot?: (snap: TransferSnapshot) => void
  private readonly onQueueComplete?: (okCount: number, errorCount: number, skippedCount: number) => void
  private readonly resolveAdapter?: (hostId: string) => RemoteTransferAdapter

  private readonly tasks = new Map<string, InternalTransferTask>()
  private readonly order: string[] = []
  private readonly activeTargetLocks = new Set<string>()
  private readonly partMetaByLock = new Map<string, PartOwnershipMeta>()
  private activeCount = 0

  private batchHasWork = false
  private batchOkCount = 0
  private batchSkippedCount = 0
  private batchErrorCount = 0

  private throttleTimer: ReturnType<typeof setTimeout> | null = null
  private lastEmitMs = 0
  private isShutdown = false

  constructor(options: TransferManagerOptions = {}) {
    this.maxConcurrent = Math.max(1, Math.floor(options.maxConcurrent ?? 3))
    this.onSnapshot = options.onSnapshot
    this.onQueueComplete = options.onQueueComplete
    this.resolveAdapter = options.resolveAdapter
  }

  private getTaskAdapter(task: InternalTransferTask): RemoteTransferAdapter {
    if (this.resolveAdapter) {
      return this.resolveAdapter(task.hostId)
    }
    return task.adapter
  }

  setMaxConcurrent(n: number): void {
    const next = Math.max(1, Math.floor(n))
    if (next === this.maxConcurrent) return
    this.maxConcurrent = next
    this.emitSnapshotNow()
    this.pumpQueue()
  }

  getSnapshot(): TransferSnapshot {
    const items: TransferItemSnapshot[] = []
    let activeCount = 0
    let queuedCount = 0
    let pausedCount = 0
    let errorCount = 0
    let completedCount = 0
    let skippedCount = 0

    for (const id of this.order) {
      const task = this.tasks.get(id)
      if (!task) continue
      const percent =
        task.totalBytes <= 0
          ? task.status === 'completed'
            ? 100
            : 0
          : Math.min(100, Math.floor((task.transferredBytes / task.totalBytes) * 100))

      items.push({
        id: task.id,
        direction: task.direction,
        hostId: task.hostId,
        hostName: task.hostName,
        sourcePath: task.sourcePath,
        targetPath: task.targetPath,
        fileName: task.fileName,
        totalBytes: task.totalBytes,
        transferredBytes: task.transferredBytes,
        percent,
        speedBps: task.speedBps,
        etaSeconds: task.etaSeconds,
        status: task.status,
        phase: task.phase,
        verifiedBytes: task.verifiedBytes,
        verifyTotalBytes: task.verifyTotalBytes,
        error: task.error,
        createdAt: task.createdAt
      })

      if (task.status === 'active') activeCount += 1
      else if (task.status === 'queued') queuedCount += 1
      else if (task.status === 'paused') pausedCount += 1
      else if (task.status === 'error') errorCount += 1
      else if (task.status === 'completed') completedCount += 1
      else if (task.status === 'skipped') skippedCount += 1
    }

    return {
      items,
      activeCount,
      queuedCount,
      pausedCount,
      errorCount,
      completedCount,
      skippedCount,
      maxConcurrent: this.maxConcurrent
    }
  }

  async checkConflicts(params: CheckConflictsParams): Promise<TransferConflict[]> {
    const { direction, adapter, sourcePaths, targetDir } = params
    const expanded =
      direction === 'upload'
        ? await expandLocalSources(sourcePaths, targetDir)
        : await expandRemoteSources(adapter, sourcePaths, targetDir)

    const conflicts: TransferConflict[] = []
    const dirNamesCache = new Map<string, Set<string>>()

    for (const item of expanded) {
      if (item.error) continue

      if (direction === 'upload') {
        if (!(await adapter.exists(item.targetPath))) continue
        const targetStat = await adapter.stat(item.targetPath)
        const dir = posixDirname(item.targetPath)
        let existingNames = dirNamesCache.get(dir)
        if (!existingNames) {
          existingNames = await listRemoteNames(adapter, dir)
          dirNamesCache.set(dir, existingNames)
        }
        conflicts.push({
          sourcePath: item.sourcePath,
          sourceName: item.fileName,
          sourceSize: item.totalBytes,
          targetPath: item.targetPath,
          targetSize: targetStat.size,
          targetMtimeMs: targetStat.mtimeMs,
          suggestedName: suggestNonConflictingName(item.fileName, existingNames)
        })
      } else {
        const targetStat = await localStatSafe(item.targetPath)
        if (!targetStat) continue
        const dir = path.dirname(item.targetPath)
        let existingNames = dirNamesCache.get(dir)
        if (!existingNames) {
          existingNames = await listLocalNames(dir)
          dirNamesCache.set(dir, existingNames)
        }
        conflicts.push({
          sourcePath: item.sourcePath,
          sourceName: item.fileName,
          sourceSize: item.totalBytes,
          targetPath: item.targetPath,
          targetSize: targetStat.size,
          targetMtimeMs: targetStat.mtimeMs,
          suggestedName: suggestNonConflictingName(item.fileName, existingNames)
        })
      }
    }

    return conflicts
  }

  async enqueue(params: EnqueueTransferParams): Promise<TransferSnapshot> {
    const {
      direction,
      hostId,
      hostName,
      adapter,
      sourcePaths,
      targetDir,
      conflictResolution = 'backup-overwrite'
    } = params

    const expanded =
      direction === 'upload'
        ? await expandLocalSources(sourcePaths, targetDir)
        : await expandRemoteSources(adapter, sourcePaths, targetDir)

    const now = Date.now()
    for (const item of expanded) {
      const id = crypto.randomUUID()
      const hasError = Boolean(item.error)
      const task: InternalTransferTask = {
        id,
        direction,
        hostId,
        hostName,
        adapter,
        sourcePath: item.sourcePath,
        sourceMtimeMs: 0,
        targetPath: item.targetPath,
        fileName: item.fileName,
        totalBytes: item.totalBytes,
        transferredBytes: 0,
        speedBps: 0,
        etaSeconds: null,
        status: hasError ? 'error' : 'queued',
        phase: undefined,
        verifiedBytes: 0,
        verifyTotalBytes: 0,
        error: item.error,
        createdAt: now,
        conflictResolution,
        hasWrittenPart: false,
        control: null
      }
      this.tasks.set(id, task)
      this.order.push(id)
      this.batchHasWork = true
      if (hasError) {
        this.batchErrorCount += 1
      }
    }

    this.emitSnapshotNow()
    this.pumpQueue()
    this.checkQueueComplete()
    return this.getSnapshot()
  }

  pause(id: string): void {
    const task = this.tasks.get(id)
    if (!task) return
    if (task.status === 'queued') {
      task.status = 'paused'
      task.speedBps = 0
      task.etaSeconds = null
      this.emitSnapshotNow()
      return
    }
    if (task.status === 'active' && task.control) {
      task.control.pause()
    }
  }

  resume(id: string): void {
    const task = this.tasks.get(id)
    if (!task || task.status !== 'paused') return
    task.status = 'queued'
    task.error = undefined
    this.emitSnapshotNow()
    this.pumpQueue()
  }

  cancel(id: string): void {
    const task = this.tasks.get(id)
    if (!task) return
    if (task.status === 'queued' || task.status === 'paused') {
      const wasPaused = task.status === 'paused'
      task.status = 'cancelled'
      task.speedBps = 0
      task.etaSeconds = null
      // P0-03 & R2-03：仅当任务已写过 .part、无同目标活动任务且归属本任务时清理；
      // 清理期间保持目标锁，完成后再释放并调度同目标后续任务
      const lockKey = makeTargetLockKey(task.direction, task.hostId, task.targetPath)
      if (
        wasPaused &&
        task.hasWrittenPart &&
        !this.activeTargetLocks.has(lockKey) &&
        this.partMetaByLock.get(lockKey)?.taskId === task.id
      ) {
        this.partMetaByLock.delete(lockKey)
        task.hasWrittenPart = false
        this.activeTargetLocks.add(lockKey)
        const partPath = `${task.targetPath}${PART_SUFFIX}`
        void this.cleanupPartFile(task, partPath).finally(() => {
          this.activeTargetLocks.delete(lockKey)
          this.pumpQueue()
        })
      }
      this.emitSnapshotNow()
      this.checkQueueComplete()
      return
    }
    if (task.status === 'active' && task.control) {
      task.control.cancel()
    }
  }

  retry(id: string): void {
    const task = this.tasks.get(id)
    if (!task) return
    if (task.status !== 'error' && task.status !== 'cancelled') return
    task.status = 'queued'
    task.error = undefined
    task.speedBps = 0
    task.etaSeconds = null
    this.batchHasWork = true
    this.emitSnapshotNow()
    this.pumpQueue()
  }

  pauseAll(): void {
    for (const id of this.order) {
      const task = this.tasks.get(id)
      if (!task) continue
      if (task.status === 'queued' || task.status === 'active') {
        this.pause(id)
      }
    }
  }

  resumeAll(): void {
    for (const id of this.order) {
      const task = this.tasks.get(id)
      if (!task) continue
      if (task.status === 'paused') {
        this.resume(id)
      }
    }
  }

  clearCompleted(): void {
    const remaining: string[] = []
    for (const id of this.order) {
      const task = this.tasks.get(id)
      if (!task) continue
      if (task.status === 'completed' || task.status === 'skipped' || task.status === 'cancelled') {
        this.tasks.delete(id)
      } else {
        remaining.push(id)
      }
    }
    this.order.length = 0
    this.order.push(...remaining)
    this.emitSnapshotNow()
  }

  shutdown(): void {
    this.isShutdown = true
    if (this.throttleTimer) {
      clearTimeout(this.throttleTimer)
      this.throttleTimer = null
    }
    for (const id of this.order) {
      const task = this.tasks.get(id)
      if (!task) continue
      if (task.status === 'active' && task.control) {
        task.control.cancel()
      } else if (task.status === 'queued') {
        task.status = 'cancelled'
      }
    }
  }

  private pumpQueue(): void {
    if (this.isShutdown) return
    while (this.activeCount < this.maxConcurrent) {
      const next = this.findNextQueued()
      if (!next) break
      this.startTask(next)
    }
  }

  private findNextQueued(): InternalTransferTask | null {
    for (const id of this.order) {
      const task = this.tasks.get(id)
      if (!task || task.status !== 'queued') continue
      const lockKey = makeTargetLockKey(task.direction, task.hostId, task.targetPath)
      if (!this.activeTargetLocks.has(lockKey)) {
        return task
      }
    }
    return null
  }

  private startTask(task: InternalTransferTask): void {
    const lockKey = makeTargetLockKey(task.direction, task.hostId, task.targetPath)
    this.activeCount += 1
    this.activeTargetLocks.add(lockKey)
    task.status = 'active'
    task.phase = 'transferring'
    task.verifiedBytes = 0
    task.verifyTotalBytes = 0
    task.error = undefined
    const earlyControl: ActiveTransferControl = {
      intent: null,
      pause: () => {
        if (!earlyControl.intent) earlyControl.intent = 'pause'
      },
      cancel: () => {
        earlyControl.intent = 'cancel'
      }
    }
    task.control = earlyControl
    this.emitSnapshotNow()

    void this.runTask(task, lockKey).finally(() => {
      task.control = null
      task.phase = undefined
      this.activeTargetLocks.delete(lockKey)
      this.activeCount = Math.max(0, this.activeCount - 1)
      this.emitSnapshotNow()
      this.pumpQueue()
      this.checkQueueComplete()
    })
  }

  private async statSource(task: InternalTransferTask): Promise<{ size: number; mtimeMs: number }> {
    if (task.direction === 'upload') {
      const st = await fs.promises.stat(task.sourcePath)
      return { size: st.size, mtimeMs: Math.round(st.mtimeMs) }
    }
    const adapter = this.getTaskAdapter(task)
    const st = await adapter.stat(task.sourcePath)
    return { size: st.size, mtimeMs: Math.round(st.mtimeMs) }
  }

  private async runTask(task: InternalTransferTask, lockKey: string): Promise<void> {
    const partPath = `${task.targetPath}${PART_SUFFIX}`

    try {
      // P1-02：若策略为 skip 且目标已存在，独立标记为 skipped，不计入 completed，实际传输字节为 0
      if (task.conflictResolution === 'skip' && (await this.targetExists(task, task.targetPath))) {
        task.transferredBytes = 0
        task.speedBps = 0
        task.etaSeconds = 0
        task.status = 'skipped'
        this.batchSkippedCount += 1
        return
      }

      // P0-01：每次启动/续传前实时获取源文件大小与修改时间，确保续传源身份一致
      const srcMeta = await this.statSource(task)
      task.totalBytes = srcMeta.size
      task.sourceMtimeMs = srcMeta.mtimeMs

      // 确保目标父目录存在
      if (task.direction === 'upload') {
        await ensureRemoteDir(this.getTaskAdapter(task), posixDirname(task.targetPath))
      } else {
        await fs.promises.mkdir(path.dirname(task.targetPath), { recursive: true })
      }

      // P0-01：仅当 .part 元数据与当前源文件（路径/主机/方向/大小/mtimeMs）完全匹配时才允许续传，
      // 否则废弃旧 .part 从 0 重新完整传输，防止跨版本拼接损坏
      const existingMeta = this.partMetaByLock.get(lockKey)
      const canResume =
        Boolean(existingMeta) &&
        existingMeta!.direction === task.direction &&
        existingMeta!.hostId === task.hostId &&
        existingMeta!.sourcePath === task.sourcePath &&
        existingMeta!.totalBytes === task.totalBytes &&
        existingMeta!.sourceMtimeMs === task.sourceMtimeMs

      // R2-01 & R6-05：元数据匹配后，对源文件 [0..existingPartSize) 与 .part [0..existingPartSize)
      // 做可主动中断的 SHA-256 逐字节前缀校验，杜绝跨版本拼接并支持校验期间立即取消/暂停
      let startOffset = 0
      if (canResume) {
        const existingPartSize = await this.getPartSize(task, partPath)
        if (existingPartSize > 0 && existingPartSize <= task.totalBytes) {
          const preVerifyAbortHandlers = new Set<() => void>()
          const preVerifyControl = this.createAbortableControl(task.control?.intent ?? null, preVerifyAbortHandlers)
          task.control = preVerifyControl
          const prefixCheck = await this.verifyPartPrefixMatchesSource(
            task,
            partPath,
            existingPartSize,
            preVerifyAbortHandlers
          )
          if (preVerifyControl.intent === 'cancel') {
            task.status = 'cancelled'
            task.speedBps = 0
            task.etaSeconds = null
            if (this.partMetaByLock.get(lockKey)?.taskId === task.id) {
              this.partMetaByLock.delete(lockKey)
              task.hasWrittenPart = false
              await this.cleanupPartFile(task, partPath)
            }
            return
          }
          if (preVerifyControl.intent === 'pause') {
            task.status = 'paused'
            task.speedBps = 0
            task.etaSeconds = null
            return
          }
          if (prefixCheck.status === 'error') {
            // R7-03：续传前校验读取失败（如网络闪断/临时权限问题）时保留原有 .part 与进度，绝不从 0 覆盖重传
            task.transferredBytes = existingPartSize
            throw new Error(MSG.errors.transferResumeVerifyReadFailed(prefixCheck.reason))
          }
          if (prefixCheck.status === 'match') {
            startOffset = existingPartSize
          }
        }
      }

      // R5-01：进入写入前先检查早期取消/暂停意图
      if (task.control?.intent === 'cancel') {
        task.status = 'cancelled'
        task.speedBps = 0
        task.etaSeconds = null
        return
      }
      if (task.control?.intent === 'pause') {
        task.status = 'paused'
        task.speedBps = 0
        task.etaSeconds = null
        return
      }

      this.partMetaByLock.set(lockKey, {
        taskId: task.id,
        direction: task.direction,
        hostId: task.hostId,
        sourcePath: task.sourcePath,
        totalBytes: task.totalBytes,
        sourceMtimeMs: task.sourceMtimeMs
      })
      task.hasWrittenPart = true
      task.transferredBytes = startOffset

      if (task.totalBytes === 0) {
        await this.writeEmptyPart(task, partPath)
      } else if (startOffset < task.totalBytes) {
        const outcome = await this.streamToPart(task, partPath, startOffset)
        if (outcome === 'paused') {
          task.status = 'paused'
          task.speedBps = 0
          task.etaSeconds = null
          return
        }
        if (outcome === 'cancelled') {
          task.status = 'cancelled'
          task.speedBps = 0
          task.etaSeconds = null
          this.partMetaByLock.delete(lockKey)
          task.hasWrittenPart = false
          await this.cleanupPartFile(task, partPath)
          return
        }
      }

      // R5-01：切换为校验/提交阶段控制器时必须继承已有取消/暂停意图
      const verifyAbortHandlers = new Set<() => void>()
      const postStreamControl = this.createAbortableControl(task.control?.intent ?? null, verifyAbortHandlers)
      task.control = postStreamControl

      // R5-01：所有文件（包括 0 字节空文件）在校验与提交前统一响应取消/暂停意图
      if (postStreamControl.intent === 'cancel') {
        task.status = 'cancelled'
        task.speedBps = 0
        task.etaSeconds = null
        this.partMetaByLock.delete(lockKey)
        task.hasWrittenPart = false
        await this.cleanupPartFile(task, partPath)
        return
      }
      if (postStreamControl.intent === 'pause') {
        task.status = 'paused'
        task.speedBps = 0
        task.etaSeconds = null
        return
      }

      const actualPartSize = await this.getPartSize(task, partPath)
      if (actualPartSize !== task.totalBytes) {
        throw new Error(MSG.errors.transferPartSizeMismatch(task.totalBytes, actualPartSize))
      }
      const postSrcMeta = await this.statSource(task)
      if (postSrcMeta.size !== task.totalBytes || postSrcMeta.mtimeMs !== task.sourceMtimeMs) {
        this.partMetaByLock.delete(lockKey)
        task.hasWrittenPart = false
        await this.cleanupPartFile(task, partPath)
        throw new Error(MSG.errors.transferSourceChanged)
      }
      if (task.totalBytes > 0) {
        const verifyRes = await this.verifyPartPrefixMatchesSource(
          task,
          partPath,
          task.totalBytes,
          verifyAbortHandlers
        )
        if (postStreamControl.intent === 'cancel') {
          task.status = 'cancelled'
          task.speedBps = 0
          task.etaSeconds = null
          this.partMetaByLock.delete(lockKey)
          task.hasWrittenPart = false
          await this.cleanupPartFile(task, partPath)
          return
        }
        if (postStreamControl.intent === 'pause') {
          task.status = 'paused'
          task.speedBps = 0
          task.etaSeconds = null
          return
        }
        if (verifyRes.status === 'mismatch') {
          this.partMetaByLock.delete(lockKey)
          task.hasWrittenPart = false
          await this.cleanupPartFile(task, partPath)
          throw new Error(MSG.errors.transferSourceContentChanged)
        }
        if (verifyRes.status === 'error') {
          // R5-02：校验读取失败（权限不足/断网等）明确提示真实原因，不误报内容变化，且保留 .part 便于重试
          throw new Error(MSG.errors.transferVerifyReadFailed(verifyRes.reason))
        }
      }

      // R5-01：最终提交前再次统一拦截取消/暂停（覆盖 0 字节及校验后的极短窗口）
      if (postStreamControl.intent === 'cancel') {
        task.status = 'cancelled'
        task.speedBps = 0
        task.etaSeconds = null
        this.partMetaByLock.delete(lockKey)
        task.hasWrittenPart = false
        await this.cleanupPartFile(task, partPath)
        return
      }
      if (postStreamControl.intent === 'pause') {
        task.status = 'paused'
        task.speedBps = 0
        task.etaSeconds = null
        return
      }

      // 提交 .part 到最终目标（处理冲突策略与失败回滚）
      const committed = await this.commitPartFile(task, partPath)
      this.partMetaByLock.delete(lockKey)
      task.hasWrittenPart = false

      if (committed === 'skipped') {
        task.transferredBytes = 0
        task.speedBps = 0
        task.etaSeconds = 0
        task.status = 'skipped'
        this.batchSkippedCount += 1
        return
      }

      task.transferredBytes = task.totalBytes
      task.speedBps = 0
      task.etaSeconds = 0
      task.status = 'completed'
      this.batchOkCount += 1
    } catch (err) {
      if (task.control?.intent === 'pause') {
        task.status = 'paused'
        task.speedBps = 0
        task.etaSeconds = null
        return
      }
      if (task.control?.intent === 'cancel') {
        task.status = 'cancelled'
        task.speedBps = 0
        task.etaSeconds = null
        this.partMetaByLock.delete(lockKey)
        task.hasWrittenPart = false
        await this.cleanupPartFile(task, partPath)
        return
      }
      task.status = 'error'
      task.speedBps = 0
      task.etaSeconds = null
      task.error = (err as Error)?.message ?? String(err)
      this.batchErrorCount += 1
    }
  }

  private async targetExists(task: InternalTransferTask, targetPath: string): Promise<boolean> {
    if (task.direction === 'upload') {
      return this.getTaskAdapter(task).exists(targetPath)
    }
    return (await localStatSafe(targetPath)) !== null
  }

  private async getPartSize(task: InternalTransferTask, partPath: string): Promise<number> {
    if (task.direction === 'upload') {
      const adapter = this.getTaskAdapter(task)
      if (!(await adapter.exists(partPath))) return 0
      const st = await adapter.stat(partPath)
      return st.size
    }
    const st = await localStatSafe(partPath)
    return st ? st.size : 0
  }

  private async writeEmptyPart(task: InternalTransferTask, partPath: string): Promise<void> {
    if (task.direction === 'download') {
      await fs.promises.writeFile(partPath, Buffer.alloc(0))
      return
    }
    const adapter = this.getTaskAdapter(task)
    const ws = adapter.createWriteStream(partPath, { flags: 'w' })
    await new Promise<void>((resolve, reject) => {
      let settled = false
      let hadError = false
      ws.on('error', (err) => {
        hadError = true
        if (!settled) {
          settled = true
          reject(err)
        }
      })
      ws.once('finish', () => {
        if (!settled) {
          settled = true
          resolve()
        }
      })
      ws.once('close', () => {
        if (!settled) {
          settled = true
          if (!hadError) resolve()
          else reject(new Error(MSG.errors.transferEmptyWriteClosed))
        }
      })
      ws.end()
    })
  }

  private streamToPart(
    task: InternalTransferTask,
    partPath: string,
    startOffset: number
  ): Promise<'done' | 'paused' | 'cancelled'> {
    return new Promise((resolve, reject) => {
      if (task.control?.intent === 'cancel') {
        resolve('cancelled')
        return
      }
      if (task.control?.intent === 'pause') {
        resolve('paused')
        return
      }

      const adapter = this.getTaskAdapter(task)
      const readStream: Readable =
        task.direction === 'upload'
          ? fs.createReadStream(task.sourcePath, { start: startOffset })
          : adapter.createReadStream(task.sourcePath, { start: startOffset })

      const writeOptions = startOffset > 0 ? { flags: 'r+', start: startOffset } : { flags: 'w' }
      const writeStream: Writable =
        task.direction === 'upload'
          ? adapter.createWriteStream(partPath, writeOptions)
          : fs.createWriteStream(partPath, writeOptions)

      let settled = false
      let readEnded = false
      let writeFinished = false
      let writeHadError = false
      let lastSampleTime = Date.now()
      let lastSampleBytes = startOffset

      const finishWith = (outcome: 'done' | 'paused' | 'cancelled') => {
        if (settled) return
        settled = true
        resolve(outcome)
      }

      const failWith = (err: unknown) => {
        if (settled) return
        settled = true
        reject(err)
      }

      const control: ActiveTransferControl = {
        intent: null,
        pause: () => {
          if (control.intent || settled) return
          control.intent = 'pause'
          readStream.pause()
          readStream.destroy()
          writeStream.end()
        },
        cancel: () => {
          if (control.intent === 'cancel' || settled) return
          control.intent = 'cancel'
          readStream.pause()
          readStream.destroy()
          writeStream.destroy()
          finishWith('cancelled')
        }
      }
      task.control = control

      readStream.on('data', (chunk: Buffer | string) => {
        if (control.intent || settled) return
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        const ok = writeStream.write(buf)
        if (!ok) {
          readStream.pause()
          writeStream.once('drain', () => {
            if (!control.intent && !settled) {
              readStream.resume()
            }
          })
        }

        task.transferredBytes += buf.length
        const now = Date.now()
        const elapsedMs = now - lastSampleTime
        if (elapsedMs >= SPEED_SAMPLE_MIN_MS) {
          const deltaBytes = task.transferredBytes - lastSampleBytes
          const instantBps = (deltaBytes * 1000) / elapsedMs
          task.speedBps =
            task.speedBps > 0 ? Math.round(instantBps * 0.7 + task.speedBps * 0.3) : Math.round(instantBps)
          const remaining = Math.max(0, task.totalBytes - task.transferredBytes)
          task.etaSeconds = task.speedBps > 0 ? Math.ceil(remaining / task.speedBps) : null
          lastSampleTime = now
          lastSampleBytes = task.transferredBytes
        }
        this.emitSnapshotThrottled()
      })

      readStream.once('end', () => {
        readEnded = true
        if (!control.intent && !settled) {
          writeStream.end()
        }
      })

      readStream.once('close', () => {
        if (settled || readEnded) return
        if (control.intent === 'pause') return
        if (control.intent === 'cancel') {
          finishWith('cancelled')
          return
        }
        writeStream.destroy()
        failWith(new Error(MSG.errors.transferReadStreamClosed))
      })

      readStream.on('error', (err) => {
        if (control.intent === 'pause') return
        if (control.intent === 'cancel') {
          finishWith('cancelled')
          return
        }
        writeStream.destroy()
        failWith(err)
      })

      writeStream.once('finish', () => {
        writeFinished = true
        if (control.intent === 'pause') {
          finishWith('paused')
        } else if (control.intent === 'cancel') {
          finishWith('cancelled')
        } else {
          finishWith('done')
        }
      })

      writeStream.once('close', () => {
        if (settled) return
        if (control.intent === 'pause') {
          finishWith('paused')
        } else if (control.intent === 'cancel') {
          finishWith('cancelled')
        } else if (writeFinished || (readEnded && !writeHadError)) {
          // ssh2 的 SFTP WriteStream 在 end() 后常直接触发 close 而早于/不触发 finish；
          // 读流已完整结束且无写错误时视为完成，随后由 actualPartSize === totalBytes 校验最终完整性
          finishWith('done')
        } else {
          readStream.destroy()
          failWith(new Error(MSG.errors.transferWriteStreamClosed))
        }
      })

      writeStream.on('error', (err) => {
        writeHadError = true
        if (control.intent === 'pause') {
          finishWith('paused')
          return
        }
        if (control.intent === 'cancel') {
          finishWith('cancelled')
          return
        }
        readStream.destroy()
        failWith(err)
      })
    })
  }

  private async commitPartFile(task: InternalTransferTask, partPath: string): Promise<'committed' | 'skipped'> {
    const exists = await this.targetExists(task, task.targetPath)

    if (!exists) {
      await this.renameTarget(task, partPath, task.targetPath)
      return 'committed'
    }

    switch (task.conflictResolution) {
      case 'skip': {
        await this.cleanupPartFile(task, partPath)
        return 'skipped'
      }
      case 'rename': {
        if (task.direction === 'upload') {
          const adapter = this.getTaskAdapter(task)
          const dir = posixDirname(task.targetPath)
          const existingNames = await listRemoteNames(adapter, dir)
          const newName = suggestNonConflictingName(task.fileName, existingNames)
          const newTarget = posixJoin(dir, newName)
          await adapter.renameRaw(partPath, newTarget)
          task.targetPath = newTarget
          task.fileName = newName
        } else {
          const dir = path.dirname(task.targetPath)
          const existingNames = await listLocalNames(dir)
          const newName = suggestNonConflictingName(task.fileName, existingNames)
          const newTarget = path.join(dir, newName)
          await fs.promises.rename(partPath, newTarget)
          task.targetPath = newTarget
          task.fileName = newName
        }
        return 'committed'
      }
      case 'backup-overwrite': {
        if (task.direction === 'upload') {
          const adapter = this.getTaskAdapter(task)
          const dir = posixDirname(task.targetPath)
          const existingNames = await listRemoteNames(adapter, dir)
          const bakName = suggestBackupName(task.fileName, existingNames)
          const bakPath = posixJoin(dir, bakName)
          await adapter.renameRaw(task.targetPath, bakPath)
          try {
            await adapter.renameRaw(partPath, task.targetPath)
          } catch (commitErr) {
            const commitMsg = (commitErr as Error)?.message ?? String(commitErr)
            try {
              await adapter.renameRaw(bakPath, task.targetPath)
            } catch {
              throw new Error(MSG.errors.transferCommitRollbackFailed(bakPath, commitMsg))
            }
            throw new Error(MSG.errors.transferCommitRestored(commitMsg))
          }
        } else {
          const dir = path.dirname(task.targetPath)
          const existingNames = await listLocalNames(dir)
          const bakName = suggestBackupName(task.fileName, existingNames)
          const bakPath = path.join(dir, bakName)
          await fs.promises.rename(task.targetPath, bakPath)
          try {
            await fs.promises.rename(partPath, task.targetPath)
          } catch (commitErr) {
            const commitMsg = (commitErr as Error)?.message ?? String(commitErr)
            try {
              await fs.promises.rename(bakPath, task.targetPath)
            } catch {
              throw new Error(MSG.errors.transferCommitRollbackFailed(bakPath, commitMsg))
            }
            throw new Error(MSG.errors.transferCommitRestored(commitMsg))
          }
        }
        return 'committed'
      }
      case 'overwrite': {
        // P0-02：优先原子替换；不支持时先把原文件移至临时备份，提交成功后再删备份，失败立即回滚原文件
        const prevBackupPath = `${task.targetPath}.orca-sftp.prev.${crypto.randomBytes(4).toString('hex')}`
        if (task.direction === 'upload') {
          const adapter = this.getTaskAdapter(task)
          try {
            await adapter.renameRaw(partPath, task.targetPath)
            return 'committed'
          } catch {
            // 降级为带临时备份与回滚的安全替换
          }
          await adapter.renameRaw(task.targetPath, prevBackupPath)
          try {
            await adapter.renameRaw(partPath, task.targetPath)
          } catch (commitErr) {
            const commitMsg = (commitErr as Error)?.message ?? String(commitErr)
            try {
              await adapter.renameRaw(prevBackupPath, task.targetPath)
            } catch {
              throw new Error(MSG.errors.transferOverwriteRollbackFailed(prevBackupPath, commitMsg))
            }
            throw new Error(MSG.errors.transferOverwriteRestored(commitMsg))
          }
          await removeRemoteFileQuiet(adapter, prevBackupPath)
        } else {
          try {
            await fs.promises.rename(partPath, task.targetPath)
            return 'committed'
          } catch {
            // 降级为带临时备份与回滚的安全替换
          }
          await fs.promises.rename(task.targetPath, prevBackupPath)
          try {
            await fs.promises.rename(partPath, task.targetPath)
          } catch (commitErr) {
            const commitMsg = (commitErr as Error)?.message ?? String(commitErr)
            try {
              await fs.promises.rename(prevBackupPath, task.targetPath)
            } catch {
              throw new Error(MSG.errors.transferOverwriteRollbackFailed(prevBackupPath, commitMsg))
            }
            throw new Error(MSG.errors.transferOverwriteRestored(commitMsg))
          }
          await removeLocalFileQuiet(prevBackupPath)
        }
        return 'committed'
      }
    }
  }

  private async renameTarget(task: InternalTransferTask, fromPath: string, toPath: string): Promise<void> {
    if (task.direction === 'upload') {
      await this.getTaskAdapter(task).renameRaw(fromPath, toPath)
    } else {
      await fs.promises.rename(fromPath, toPath)
    }
  }

  private createAbortableControl(
    inheritedIntent: 'pause' | 'cancel' | null,
    abortHandlers: Set<() => void>
  ): ActiveTransferControl {
    const control: ActiveTransferControl = {
      intent: inheritedIntent,
      pause: () => {
        if (!control.intent) {
          control.intent = 'pause'
          for (const fn of abortHandlers) fn()
        }
      },
      cancel: () => {
        if (control.intent !== 'cancel') {
          control.intent = 'cancel'
          for (const fn of abortHandlers) fn()
        }
      }
    }
    return control
  }

  private async hashStreamPrefix(
    stream: Readable,
    byteLength: number,
    shouldAbort?: () => boolean,
    abortHandlers?: Set<() => void>,
    onProgress?: (hashedBytes: number) => void
  ): Promise<{ ok: true; hash: string } | { ok: false; aborted?: boolean; error?: string }> {
    return new Promise((resolve) => {
      const hash = crypto.createHash('sha256')
      let remaining = byteLength
      let hashed = 0
      let settled = false
      const onAbort = () => {
        if (settled) return
        stream.destroy()
        finish({ ok: false, aborted: true })
      }
      const finish = (res: { ok: true; hash: string } | { ok: false; aborted?: boolean; error?: string }) => {
        if (settled) return
        settled = true
        abortHandlers?.delete(onAbort)
        resolve(res)
      }
      abortHandlers?.add(onAbort)
      if (shouldAbort?.()) {
        onAbort()
        return
      }
      stream.on('data', (chunk: Buffer | string) => {
        if (settled) return
        if (shouldAbort?.()) {
          onAbort()
          return
        }
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        if (buf.length >= remaining) {
          hash.update(buf.subarray(0, remaining))
          hashed += remaining
          remaining = 0
          onProgress?.(hashed)
          stream.destroy()
          finish({ ok: true, hash: hash.digest('hex') })
        } else {
          hash.update(buf)
          hashed += buf.length
          remaining -= buf.length
          onProgress?.(hashed)
        }
      })
      stream.on('error', (err: Error) => {
        if (shouldAbort?.()) {
          finish({ ok: false, aborted: true })
          return
        }
        finish({ ok: false, error: err?.message || String(err) })
      })
      stream.once('end', () => {
        if (settled) return
        if (remaining === 0) finish({ ok: true, hash: hash.digest('hex') })
        else finish({ ok: false, error: MSG.errors.transferShortRead(remaining) })
      })
      stream.once('close', () => {
        if (settled) return
        if (shouldAbort?.()) {
          finish({ ok: false, aborted: true })
        } else if (remaining === 0) {
          finish({ ok: true, hash: hash.digest('hex') })
        } else {
          finish({ ok: false, error: MSG.errors.transferVerifyStreamClosed })
        }
      })
    })
  }

  private async verifyPartPrefixMatchesSource(
    task: InternalTransferTask,
    partPath: string,
    prefixBytes: number,
    abortHandlers?: Set<() => void>
  ): Promise<{ status: 'match' } | { status: 'mismatch' } | { status: 'aborted' } | { status: 'error'; reason: string }> {
    if (prefixBytes <= 0) return { status: 'mismatch' }
    const shouldAbort = () => Boolean(task.control?.intent)
    const prevPhase = task.phase
    task.phase = 'verifying'
    task.verifiedBytes = 0
    task.verifyTotalBytes = prefixBytes
    task.speedBps = 0
    task.etaSeconds = null
    this.emitSnapshotNow()

    let srcHashed = 0
    let partHashed = 0
    const reportVerifyProgress = () => {
      const nextVerified = Math.min(srcHashed, partHashed)
      if (nextVerified !== task.verifiedBytes) {
        task.verifiedBytes = nextVerified
        this.emitSnapshotThrottled()
      }
    }

    try {
      const adapter = this.getTaskAdapter(task)
      const srcStream: Readable =
        task.direction === 'upload'
          ? fs.createReadStream(task.sourcePath, { start: 0, end: prefixBytes - 1 })
          : adapter.createReadStream(task.sourcePath, { start: 0 })
      const partStream: Readable =
        task.direction === 'upload'
          ? adapter.createReadStream(partPath, { start: 0 })
          : fs.createReadStream(partPath, { start: 0, end: prefixBytes - 1 })

      const [srcRes, partRes] = await Promise.all([
        this.hashStreamPrefix(srcStream, prefixBytes, shouldAbort, abortHandlers, (n) => {
          srcHashed = n
          reportVerifyProgress()
        }),
        this.hashStreamPrefix(partStream, prefixBytes, shouldAbort, abortHandlers, (n) => {
          partHashed = n
          reportVerifyProgress()
        })
      ])
      if (shouldAbort() || (!srcRes.ok && srcRes.aborted) || (!partRes.ok && partRes.aborted)) {
        return { status: 'aborted' }
      }
      if (!srcRes.ok) {
        return { status: 'error', reason: srcRes.error || MSG.errors.transferReadSourceFailed }
      }
      if (!partRes.ok) {
        return { status: 'error', reason: partRes.error || MSG.errors.transferReadPartFailed }
      }
      task.verifiedBytes = prefixBytes
      this.emitSnapshotNow()
      return srcRes.hash === partRes.hash ? { status: 'match' } : { status: 'mismatch' }
    } catch (err) {
      if (shouldAbort()) return { status: 'aborted' }
      return { status: 'error', reason: err instanceof Error ? err.message : String(err) }
    } finally {
      if (task.status === 'active') {
        task.phase = prevPhase ?? 'transferring'
      }
    }
  }

  private async cleanupPartFile(task: InternalTransferTask, partPath: string): Promise<void> {
    // R2-04：将获取适配器与删除动作全部纳入异常处理，断线后取消绝不产生未处理拒绝
    try {
      if (task.direction === 'upload') {
        await removeRemoteFileQuiet(this.getTaskAdapter(task), partPath)
      } else {
        await removeLocalFileQuiet(partPath)
      }
    } catch {
      // 断线或权限异常导致无法清理远端 .part 时静默吞掉，避免崩溃 Worker
    }
  }

  private emitSnapshotThrottled(): void {
    if (!this.onSnapshot || this.isShutdown) return
    const now = Date.now()
    const elapsed = now - this.lastEmitMs
    if (elapsed >= SNAPSHOT_THROTTLE_MS) {
      this.emitSnapshotNow()
      return
    }
    if (!this.throttleTimer) {
      this.throttleTimer = setTimeout(() => {
        this.throttleTimer = null
        this.emitSnapshotNow()
      }, SNAPSHOT_THROTTLE_MS - elapsed)
      this.throttleTimer.unref?.()
    }
  }

  private emitSnapshotNow(): void {
    if (this.throttleTimer) {
      clearTimeout(this.throttleTimer)
      this.throttleTimer = null
    }
    this.lastEmitMs = Date.now()
    if (!this.onSnapshot || this.isShutdown) return
    this.onSnapshot(this.getSnapshot())
  }

  private checkQueueComplete(): void {
    if (!this.batchHasWork || this.isShutdown) return
    const snap = this.getSnapshot()
    if (snap.activeCount === 0 && snap.queuedCount === 0 && snap.pausedCount === 0) {
      const ok = this.batchOkCount
      const err = this.batchErrorCount
      const skipped = this.batchSkippedCount
      this.batchHasWork = false
      this.batchOkCount = 0
      this.batchErrorCount = 0
      this.batchSkippedCount = 0
      this.onQueueComplete?.(ok, err, skipped)
    }
  }
}
