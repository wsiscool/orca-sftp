import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable, Transform, type Writable } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import type { FileEntry, TransferSnapshot } from '../src/shared/types.ts'
import { PART_SUFFIX, posixJoin, posixNormalize } from '../src/shared/path-utils.ts'
import { TransferManager, type RemoteTransferAdapter } from '../src/worker/transfer-manager.ts'

const tempDirs: string[] = []

async function makeTempDir(prefix = 'orca-sftp-transfer-'): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface FakeAdapterOptions {
  chunkDelayMs?: number
  highWaterMark?: number
  onReadChunk?: (chunk: Buffer) => void
  onWriteChunk?: (chunk: Buffer) => void
  customListDir?: (remotePath: string, fallback: () => Promise<FileEntry[]>) => Promise<FileEntry[]>
}

class FakeRemoteTransferAdapter implements RemoteTransferAdapter {
  readonly rootDir: string
  private readonly options: FakeAdapterOptions

  constructor(rootDir: string, options: FakeAdapterOptions = {}) {
    this.rootDir = path.resolve(rootDir)
    this.options = options
  }

  toLocalPath(remotePath: string): string {
    const norm = posixNormalize(remotePath)
    const rel = norm.replace(/^\/+/, '')
    return rel ? path.join(this.rootDir, ...rel.split('/')) : this.rootDir
  }

  async listDir(remotePath: string): Promise<FileEntry[]> {
    const fallback = async (): Promise<FileEntry[]> => {
      const localDir = this.toLocalPath(remotePath)
      const dirents = await fs.promises.readdir(localDir, { withFileTypes: true })
      const entries: FileEntry[] = []
      for (const d of dirents) {
        const full = path.join(localDir, d.name)
        const st = await fs.promises.stat(full)
        entries.push({
          name: d.name,
          path: posixJoin(remotePath, d.name),
          isDirectory: st.isDirectory(),
          size: st.isDirectory() ? 0 : st.size,
          mtimeMs: st.mtimeMs,
          mode: st.mode
        })
      }
      return entries
    }
    if (this.options.customListDir) {
      return this.options.customListDir(remotePath, fallback)
    }
    return fallback()
  }

  async stat(remotePath: string): Promise<FileEntry> {
    const localPath = this.toLocalPath(remotePath)
    const st = await fs.promises.stat(localPath)
    return {
      name: path.basename(localPath),
      path: posixNormalize(remotePath),
      isDirectory: st.isDirectory(),
      size: st.isDirectory() ? 0 : st.size,
      mtimeMs: st.mtimeMs,
      mode: st.mode
    }
  }

  async exists(remotePath: string): Promise<boolean> {
    try {
      await fs.promises.stat(this.toLocalPath(remotePath))
      return true
    } catch {
      return false
    }
  }

  async mkdir(remotePath: string): Promise<void> {
    await fs.promises.mkdir(this.toLocalPath(remotePath), { recursive: true })
  }

  async renameRaw(oldPath: string, newPath: string): Promise<void> {
    await fs.promises.rename(this.toLocalPath(oldPath), this.toLocalPath(newPath))
  }

  async deleteFile(remotePath: string): Promise<void> {
    await fs.promises.rm(this.toLocalPath(remotePath), { force: true })
  }

  createReadStream(remotePath: string, options?: { start?: number }): Readable {
    const fileStream = fs.createReadStream(this.toLocalPath(remotePath), {
      start: options?.start,
      highWaterMark: this.options.highWaterMark
    })
    if (!this.options.chunkDelayMs && !this.options.onReadChunk) {
      return fileStream
    }
    const throttle = new Transform({
      transform: (chunk: Buffer, _enc, cb) => {
        this.options.onReadChunk?.(chunk)
        if (this.options.chunkDelayMs) {
          setTimeout(() => cb(null, chunk), this.options.chunkDelayMs)
        } else {
          cb(null, chunk)
        }
      }
    })
    fileStream.on('error', (err) => throttle.destroy(err))
    throttle.on('close', () => fileStream.destroy())
    return fileStream.pipe(throttle)
  }

  createWriteStream(
    remotePath: string,
    options?: { flags?: string; start?: number }
  ): Writable {
    const fileStream = fs.createWriteStream(this.toLocalPath(remotePath), {
      flags: options?.flags ?? 'w',
      start: options?.start
    })
    if (!this.options.chunkDelayMs && !this.options.onWriteChunk) {
      return fileStream
    }
    const throttle = new Transform({
      transform: (chunk: Buffer, _enc, cb) => {
        this.options.onWriteChunk?.(chunk)
        if (this.options.chunkDelayMs) {
          setTimeout(() => cb(null, chunk), this.options.chunkDelayMs)
        } else {
          cb(null, chunk)
        }
      }
    })
    throttle.pipe(fileStream)
    fileStream.on('error', (err) => throttle.destroy(err))
    throttle.on('error', (err) => fileStream.destroy(err))
    // 让外层监听 finish/close 与文件真实关闭对齐
    const proxy = new Transform({
      transform(chunk, _enc, cb) {
        cb(null, chunk)
      }
    })
    proxy.pipe(throttle)
    fileStream.once('finish', () => proxy.emit('file-finish'))
    return fileStream
  }
}

async function waitForQueueIdle(
  manager: TransferManager,
  predicate: (snap: TransferSnapshot) => boolean,
  timeoutMs = 5000
): Promise<TransferSnapshot> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const snap = manager.getSnapshot()
    if (predicate(snap)) return snap
    await delay(30)
  }
  throw new Error(`等待传输状态超时，当前快照: ${JSON.stringify(manager.getSnapshot())}`)
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
})

describe('transfer-manager', () => {
  it('支持单文件与递归目录的上传和下载', async () => {
    const localRoot = await makeTempDir('orca-sftp-local-')
    const remoteRoot = await makeTempDir('orca-sftp-remote-')
    const adapter = new FakeRemoteTransferAdapter(remoteRoot)

    // 准备本地单文件与嵌套目录
    const singleFile = path.join(localRoot, 'single.txt')
    await fs.promises.writeFile(singleFile, 'hello-upload-content', 'utf8')

    const nestedDir = path.join(localRoot, 'project')
    await fs.promises.mkdir(path.join(nestedDir, 'sub', 'deep'), { recursive: true })
    await fs.promises.writeFile(path.join(nestedDir, 'root.txt'), 'root-file', 'utf8')
    await fs.promises.writeFile(path.join(nestedDir, 'sub', 'deep', 'leaf.txt'), 'leaf-file', 'utf8')

    let completeArgs: [number, number] | null = null
    const manager = new TransferManager({
      maxConcurrent: 2,
      onQueueComplete: (ok, err) => {
        completeArgs = [ok, err]
      }
    })

    await manager.enqueue({
      direction: 'upload',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: [singleFile, nestedDir],
      targetDir: '/uploads'
    })

    const uploadSnap = await waitForQueueIdle(
      manager,
      (s) => s.activeCount === 0 && s.queuedCount === 0 && s.completedCount === 3
    )
    assert.equal(uploadSnap.errorCount, 0)
    assert.deepEqual(completeArgs, [3, 0])

    assert.equal(
      await fs.promises.readFile(adapter.toLocalPath('/uploads/single.txt'), 'utf8'),
      'hello-upload-content'
    )
    assert.equal(
      await fs.promises.readFile(adapter.toLocalPath('/uploads/project/root.txt'), 'utf8'),
      'root-file'
    )
    assert.equal(
      await fs.promises.readFile(adapter.toLocalPath('/uploads/project/sub/deep/leaf.txt'), 'utf8'),
      'leaf-file'
    )
    // 不应残留 .part 文件
    assert.equal(await adapter.exists(`/uploads/single.txt${PART_SUFFIX}`), false)

    // 反向下载到新本地目录
    const downloadDir = await makeTempDir('orca-sftp-download-')
    manager.clearCompleted()

    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: ['/uploads/single.txt', '/uploads/project'],
      targetDir: downloadDir
    })

    const downloadSnap = await waitForQueueIdle(
      manager,
      (s) => s.activeCount === 0 && s.queuedCount === 0 && s.completedCount === 3
    )
    assert.equal(downloadSnap.errorCount, 0)
    assert.equal(
      await fs.promises.readFile(path.join(downloadDir, 'single.txt'), 'utf8'),
      'hello-upload-content'
    )
    assert.equal(
      await fs.promises.readFile(path.join(downloadDir, 'project', 'sub', 'deep', 'leaf.txt'), 'utf8'),
      'leaf-file'
    )
  })

  it('支持 .orca-sftp.part 写入、暂停与断点续传', async () => {
    const localDir = await makeTempDir('orca-sftp-resume-local-')
    const remoteRoot = await makeTempDir('orca-sftp-resume-remote-')

    // 构造 160 KB 确定性二进制内容
    const payload = Buffer.alloc(160 * 1024)
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = i % 251
    }
    await fs.promises.mkdir(path.join(remoteRoot, 'data'), { recursive: true })
    await fs.promises.writeFile(path.join(remoteRoot, 'data', 'firmware.bin'), payload)

    let chunksSeen = 0
    let pausedTriggered = false
    const manager = new TransferManager({ maxConcurrent: 1 })
    const adapter = new FakeRemoteTransferAdapter(remoteRoot, {
      highWaterMark: 16 * 1024,
      chunkDelayMs: 40,
      onReadChunk: () => {
        chunksSeen += 1
        if (chunksSeen === 2 && !pausedTriggered) {
          pausedTriggered = true
          const id = manager.getSnapshot().items[0]?.id
          if (id) manager.pause(id)
        }
      }
    })

    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: ['/data/firmware.bin'],
      targetDir: localDir
    })

    const pausedSnap = await waitForQueueIdle(
      manager,
      (s) => s.pausedCount === 1 && s.activeCount === 0
    )
    const taskId = pausedSnap.items[0].id
    const partPath = path.join(localDir, `firmware.bin${PART_SUFFIX}`)
    const partStat = await fs.promises.stat(partPath)
    assert.ok(partStat.size > 0 && partStat.size < payload.length, `期望部分写入，实际 size=${partStat.size}`)
    // 目标最终文件尚未生成
    await assert.rejects(() => fs.promises.stat(path.join(localDir, 'firmware.bin')), { code: 'ENOENT' })

    // 恢复传输，从 .part 偏移断点续传至完成
    manager.resume(taskId)
    const doneSnap = await waitForQueueIdle(
      manager,
      (s) => s.completedCount === 1 && s.activeCount === 0
    )
    assert.equal(doneSnap.errorCount, 0)

    const downloaded = await fs.promises.readFile(path.join(localDir, 'firmware.bin'))
    assert.equal(downloaded.length, payload.length)
    assert.ok(downloaded.equals(payload))
    await assert.rejects(() => fs.promises.stat(partPath), { code: 'ENOENT' })
  })

  it('取消传输时自动清理 .orca-sftp.part 文件', async () => {
    const localDir = await makeTempDir('orca-sftp-cancel-local-')
    const remoteRoot = await makeTempDir('orca-sftp-cancel-remote-')

    const payload = Buffer.alloc(128 * 1024, 0x41)
    await fs.promises.mkdir(path.join(remoteRoot, 'data'), { recursive: true })
    await fs.promises.writeFile(path.join(remoteRoot, 'data', 'large.bin'), payload)

    let cancelledTriggered = false
    const manager = new TransferManager({ maxConcurrent: 1 })
    const adapter = new FakeRemoteTransferAdapter(remoteRoot, {
      highWaterMark: 16 * 1024,
      chunkDelayMs: 40,
      onReadChunk: () => {
        if (!cancelledTriggered) {
          cancelledTriggered = true
          const id = manager.getSnapshot().items[0]?.id
          if (id) manager.cancel(id)
        }
      }
    })

    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: ['/data/large.bin'],
      targetDir: localDir
    })

    const snap = await waitForQueueIdle(
      manager,
      (s) => s.activeCount === 0 && s.items[0]?.status === 'cancelled'
    )
    assert.equal(snap.items[0].status, 'cancelled')

    const partPath = path.join(localDir, `large.bin${PART_SUFFIX}`)
    // 给句柄异步关闭留少量缓冲时间后断言 .part 不存在
    await delay(50)
    await assert.rejects(() => fs.promises.stat(partPath), { code: 'ENOENT' })
    await assert.rejects(() => fs.promises.stat(path.join(localDir, 'large.bin')), { code: 'ENOENT' })
  })

  it('支持 backup-overwrite、rename 与 skip 冲突策略', async () => {
    const localDir = await makeTempDir('orca-sftp-conflict-local-')
    const remoteRoot = await makeTempDir('orca-sftp-conflict-remote-')
    const adapter = new FakeRemoteTransferAdapter(remoteRoot)

    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })
    await fs.promises.writeFile(path.join(remoteRoot, 'src', 'app.conf'), 'new-version', 'utf8')

    // 1. backup-overwrite：先检查冲突，再生成 .bak 并覆盖目标
    await fs.promises.writeFile(path.join(localDir, 'app.conf'), 'old-version', 'utf8')
    const manager = new TransferManager({ maxConcurrent: 1 })

    const conflicts = await manager.checkConflicts({
      direction: 'download',
      adapter,
      sourcePaths: ['/src/app.conf'],
      targetDir: localDir
    })
    assert.equal(conflicts.length, 1)
    assert.equal(conflicts[0].sourceName, 'app.conf')
    assert.equal(conflicts[0].suggestedName, 'app (1).conf')

    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: ['/src/app.conf'],
      targetDir: localDir,
      conflictResolution: 'backup-overwrite'
    })
    await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.completedCount === 1)
    assert.equal(await fs.promises.readFile(path.join(localDir, 'app.conf'), 'utf8'), 'new-version')
    assert.equal(await fs.promises.readFile(path.join(localDir, 'app.conf.bak'), 'utf8'), 'old-version')

    // 2. rename：保留原文件并生成 app (1).conf
    await fs.promises.writeFile(path.join(remoteRoot, 'src', 'app.conf'), 'third-version', 'utf8')
    manager.clearCompleted()
    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: ['/src/app.conf'],
      targetDir: localDir,
      conflictResolution: 'rename'
    })
    await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.completedCount === 1)
    assert.equal(await fs.promises.readFile(path.join(localDir, 'app.conf'), 'utf8'), 'new-version')
    assert.equal(await fs.promises.readFile(path.join(localDir, 'app (1).conf'), 'utf8'), 'third-version')

    // 3. skip：跳过覆盖，原文件保持不变，且独立记录为 skipped（不计入 completed）
    await fs.promises.writeFile(path.join(remoteRoot, 'src', 'app.conf'), 'should-skip', 'utf8')
    manager.clearCompleted()
    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: ['/src/app.conf'],
      targetDir: localDir,
      conflictResolution: 'skip'
    })
    const skipSnap = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(skipSnap.skippedCount, 1)
    assert.equal(skipSnap.completedCount, 0)
    assert.equal(skipSnap.items[0]?.status, 'skipped')
    assert.equal(skipSnap.items[0]?.transferredBytes, 0)
    assert.equal(await fs.promises.readFile(path.join(localDir, 'app.conf'), 'utf8'), 'new-version')
  })

  it('下载包含 ../ 路径穿越时严格拦截且不写出目标目录外', async () => {
    const parentDir = await makeTempDir('orca-sftp-traversal-parent-')
    const targetDir = path.join(parentDir, 'safe-target')
    await fs.promises.mkdir(targetDir, { recursive: true })

    const remoteRoot = await makeTempDir('orca-sftp-traversal-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'evil'), { recursive: true })
    await fs.promises.writeFile(path.join(remoteRoot, 'evil', 'ok.txt'), 'safe', 'utf8')

    // 模拟恶意 SFTP 服务器在 listDir 中返回 ../escape.txt 条目
    const adapter = new FakeRemoteTransferAdapter(remoteRoot, {
      customListDir: async (remotePath, fallback) => {
        if (posixNormalize(remotePath) === '/evil') {
          return [
            {
              name: '../escape.txt',
              path: '/evil/ok.txt',
              isDirectory: false,
              size: 4,
              mtimeMs: Date.now()
            },
            {
              name: 'ok.txt',
              path: '/evil/ok.txt',
              isDirectory: false,
              size: 4,
              mtimeMs: Date.now()
            }
          ]
        }
        return fallback()
      }
    })

    const manager = new TransferManager({ maxConcurrent: 2 })
    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'lab',
      adapter,
      sourcePaths: ['/evil', '/some/..'],
      targetDir
    })

    const snap = await waitForQueueIdle(
      manager,
      (s) => s.activeCount === 0 && s.queuedCount === 0
    )

    const errorItems = snap.items.filter((i) => i.status === 'error')
    const okItems = snap.items.filter((i) => i.status === 'completed')
    assert.equal(errorItems.length, 2)
    assert.ok(errorItems.every((i) => i.error && i.error.includes('路径穿越')))
    assert.equal(okItems.length, 1)

    // 确认 targetDir 外不存在逃逸文件
    await assert.rejects(() => fs.promises.stat(path.join(parentDir, 'escape.txt')), { code: 'ENOENT' })
    await assert.rejects(() => fs.promises.stat(path.join(targetDir, 'escape.txt')), { code: 'ENOENT' })
    // 合法文件正常落盘在 targetDir 内
    assert.equal(await fs.promises.readFile(path.join(targetDir, 'evil', 'ok.txt'), 'utf8'), 'safe')
  })

  it('P0-01: 断点续传期间源文件更新（即使同大小不同 mtime）自动废弃旧 .part 重新完整传输', async () => {
    const localDir = await makeTempDir('orca-sftp-p01-local-')
    const remoteRoot = await makeTempDir('orca-sftp-p01-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'deploy'), { recursive: true })

    // 预置旧版残留 .part（与新源文件相同大小，但不是由本次任务产生 / mtime 不一致）
    const srcFile = path.join(localDir, 'app.jar')
    await fs.promises.writeFile(srcFile, 'BBBBBBBBBB', 'utf8')
    await fs.promises.writeFile(
      path.join(remoteRoot, 'deploy', 'app.jar.orca-sftp.part'),
      'AAAAAAAAAA',
      'utf8'
    )

    const adapter = new FakeRemoteTransferAdapter(remoteRoot)
    const manager = new TransferManager({ maxConcurrent: 1 })
    await manager.enqueue({
      direction: 'upload',
      hostId: 'h1',
      hostName: 'prod',
      adapter,
      sourcePaths: [srcFile],
      targetDir: '/deploy',
      conflictResolution: 'overwrite'
    })

    const snap = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(snap.completedCount, 1)
    assert.equal(await fs.promises.readFile(path.join(remoteRoot, 'deploy', 'app.jar'), 'utf8'), 'BBBBBBBBBB')
  })

  it('P0-02 & P1-01: 覆盖与备份覆盖第二步重命名失败时自动恢复原文件不丢失', async () => {
    const localDir = await makeTempDir('orca-sftp-p02-local-')
    const remoteRoot = await makeTempDir('orca-sftp-p02-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'cfg'), { recursive: true })

    const srcFile = path.join(localDir, 'app.yml')
    await fs.promises.writeFile(srcFile, 'new-config', 'utf8')
    await fs.promises.writeFile(path.join(remoteRoot, 'cfg', 'app.yml'), 'original-config', 'utf8')

    // 模拟不支持原子覆盖且提交 .part -> app.yml 失败，但备份与回滚可成功
    const baseAdapter = new FakeRemoteTransferAdapter(remoteRoot)
    const flakyAdapter: RemoteTransferAdapter = {
      listDir: (p) => baseAdapter.listDir(p),
      stat: (p) => baseAdapter.stat(p),
      exists: (p) => baseAdapter.exists(p),
      mkdir: (p) => baseAdapter.mkdir(p),
      deleteFile: (p) => baseAdapter.deleteFile(p),
      createReadStream: (p, o) => baseAdapter.createReadStream(p, o),
      createWriteStream: (p, o) => baseAdapter.createWriteStream(p, o),
      renameRaw: async (oldPath, newPath) => {
        if (oldPath.endsWith('.orca-sftp.part') && newPath === '/cfg/app.yml') {
          throw new Error('模拟提交新文件失败')
        }
        return baseAdapter.renameRaw(oldPath, newPath)
      }
    }

    const manager = new TransferManager({ maxConcurrent: 1 })

    // 1. overwrite 策略失败自动恢复原文件
    await manager.enqueue({
      direction: 'upload',
      hostId: 'h1',
      hostName: 'prod',
      adapter: flakyAdapter,
      sourcePaths: [srcFile],
      targetDir: '/cfg',
      conflictResolution: 'overwrite'
    })
    const snap1 = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(snap1.errorCount, 1)
    assert.equal(await fs.promises.readFile(path.join(remoteRoot, 'cfg', 'app.yml'), 'utf8'), 'original-config')

    // 2. backup-overwrite 策略第二步失败自动把 .bak 回滚回原文件
    await manager.enqueue({
      direction: 'upload',
      hostId: 'h1',
      hostName: 'prod',
      adapter: flakyAdapter,
      sourcePaths: [srcFile],
      targetDir: '/cfg',
      conflictResolution: 'backup-overwrite'
    })
    const snap2 = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(snap2.errorCount, 2)
    assert.equal(await fs.promises.readFile(path.join(remoteRoot, 'cfg', 'app.yml'), 'utf8'), 'original-config')
  })

  it('P0-03: 取消同目标排队任务不会误删正在传输任务的 .part 文件', async () => {
    const localDir = await makeTempDir('orca-sftp-p03-local-')
    const remoteRoot = await makeTempDir('orca-sftp-p03-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'out'), { recursive: true })

    const srcFile = path.join(localDir, 'big.bin')
    const payload = Buffer.alloc(128 * 1024, 0x5a)
    await fs.promises.writeFile(srcFile, payload)

    const adapter = new FakeRemoteTransferAdapter(remoteRoot, { chunkDelayMs: 25 })
    const manager = new TransferManager({ maxConcurrent: 2 })

    // 入队两个同目标任务：任务 A 立即开始传输，任务 B 因目标锁处于 queued
    await manager.enqueue({
      direction: 'upload',
      hostId: 'h1',
      hostName: 'prod',
      adapter,
      sourcePaths: [srcFile],
      targetDir: '/out',
      conflictResolution: 'overwrite'
    })
    const snapWithBoth = await manager.enqueue({
      direction: 'upload',
      hostId: 'h1',
      hostName: 'prod',
      adapter,
      sourcePaths: [srcFile],
      targetDir: '/out',
      conflictResolution: 'overwrite'
    })

    const queuedTask = snapWithBoth.items.find((i) => i.status === 'queued')
    assert.ok(queuedTask, '第二个同目标任务应处于 queued 状态')
    // 取消排队中的任务 B
    manager.cancel(queuedTask.id)

    const finalSnap = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(finalSnap.completedCount, 1)
    assert.equal(finalSnap.errorCount, 0)
    const uploaded = await fs.promises.readFile(path.join(remoteRoot, 'out', 'big.bin'))
    assert.equal(uploaded.equals(payload), true)
  })

  it('P1-03: 多服务器同时上传相同远程路径并发执行不互锁', async () => {
    const localDir = await makeTempDir('orca-sftp-p13-local-')
    const remoteRootA = await makeTempDir('orca-sftp-p13-remoteA-')
    const remoteRootB = await makeTempDir('orca-sftp-p13-remoteB-')
    await fs.promises.mkdir(path.join(remoteRootA, 'opt'), { recursive: true })
    await fs.promises.mkdir(path.join(remoteRootB, 'opt'), { recursive: true })

    const srcFile = path.join(localDir, 'app.jar')
    await fs.promises.writeFile(srcFile, Buffer.alloc(64 * 1024, 0x33))

    const adapterA = new FakeRemoteTransferAdapter(remoteRootA, { chunkDelayMs: 20 })
    const adapterB = new FakeRemoteTransferAdapter(remoteRootB, { chunkDelayMs: 20 })
    const manager = new TransferManager({ maxConcurrent: 2 })

    await manager.enqueue({
      direction: 'upload',
      hostId: 'host-A',
      hostName: 'A',
      adapter: adapterA,
      sourcePaths: [srcFile],
      targetDir: '/opt'
    })
    const snap = await manager.enqueue({
      direction: 'upload',
      hostId: 'host-B',
      hostName: 'B',
      adapter: adapterB,
      sourcePaths: [srcFile],
      targetDir: '/opt'
    })
    // 两台不同服务器的同路径任务应同时处于 active 状态
    assert.equal(snap.activeCount, 2)

    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(done.completedCount, 2)
  })

  it('R2-01 & R2-02: 真实暂停后同大小同 mtime 替换源文件内容，恢复时自动识别并完整重传不拼接', async () => {
    const localDir = await makeTempDir('orca-sftp-r201-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r201-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })

    const remoteFile = path.join(remoteRoot, 'src', 'payload.bin')
    const oldPayload = Buffer.alloc(160 * 1024, 0x41) // 'A'
    const newPayload = Buffer.alloc(160 * 1024, 0x42) // 'B'
    const fixedTime = new Date(1_750_000_000_000)

    await fs.promises.writeFile(remoteFile, oldPayload)
    await fs.promises.utimes(remoteFile, fixedTime, fixedTime)

    const adapter = new FakeRemoteTransferAdapter(remoteRoot, { chunkDelayMs: 15 })
    const manager = new TransferManager({ maxConcurrent: 1 })
    const snap0 = await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter,
      sourcePaths: ['/src/payload.bin'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })
    const taskId = snap0.items[0].id

    // 等待下载部分数据后暂停
    await waitForQueueIdle(manager, (s) => {
      const t = s.items[0]
      return Boolean(t && t.transferredBytes > 0 && t.transferredBytes < t.totalBytes)
    })
    manager.pause(taskId)
    await waitForQueueIdle(manager, (s) => s.items[0]?.status === 'paused')

    // 暂停期间替换远程文件内容，但保持完全相同的大小和秒级 mtime
    await fs.promises.writeFile(remoteFile, newPayload)
    await fs.promises.utimes(remoteFile, fixedTime, fixedTime)

    // 恢复传输：必须检测到前缀哈希不匹配，废弃旧 .part 从头完整重传
    manager.resume(taskId)
    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(done.completedCount, 1)

    const downloaded = await fs.promises.readFile(path.join(localDir, 'payload.bin'))
    assert.equal(downloaded.length, newPayload.length)
    assert.equal(downloaded.equals(newPayload), true, '最终文件内容必须 100% 为新版本，严禁混入旧版本字节')
  })

  it('R2-04: 断开连接后取消暂停中的上传任务不会产生未处理异步异常', async () => {
    const localDir = await makeTempDir('orca-sftp-r204-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r204-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'up'), { recursive: true })

    const srcFile = path.join(localDir, 'data.bin')
    await fs.promises.writeFile(srcFile, Buffer.alloc(1024 * 1024, 0x55))

    let connected = true
    const baseAdapter = new FakeRemoteTransferAdapter(remoteRoot)
    const slowUploadAdapter: RemoteTransferAdapter = {
      listDir: (p) => baseAdapter.listDir(p),
      stat: (p) => baseAdapter.stat(p),
      exists: (p) => baseAdapter.exists(p),
      mkdir: (p) => baseAdapter.mkdir(p),
      renameRaw: (o, n) => baseAdapter.renameRaw(o, n),
      deleteFile: (p) => baseAdapter.deleteFile(p),
      createReadStream: (p, o) => baseAdapter.createReadStream(p, o),
      createWriteStream: (p, o) => {
        const real = baseAdapter.createWriteStream(p, o)
        const slow = new Transform({
          transform(chunk, _enc, cb) {
            setTimeout(() => cb(null, chunk), 25)
          }
        })
        slow.pipe(real)
        return slow
      }
    }
    const manager = new TransferManager({
      maxConcurrent: 1,
      resolveAdapter: () => {
        if (!connected) {
          throw new Error('远程主机尚未连接，请先建立连接')
        }
        return slowUploadAdapter
      }
    })

    const snap0 = await manager.enqueue({
      direction: 'upload',
      hostId: 'h1',
      hostName: 'prod',
      adapter: slowUploadAdapter,
      sourcePaths: [srcFile],
      targetDir: '/up'
    })
    const taskId = snap0.items[0].id

    await waitForQueueIdle(manager, (s) => (s.items[0]?.transferredBytes ?? 0) > 0)
    manager.pause(taskId)
    await waitForQueueIdle(manager, (s) => s.items[0]?.status === 'paused')

    // 模拟断网后取消任务：不得抛出 UnhandledPromiseRejection
    connected = false
    manager.cancel(taskId)
    await new Promise((r) => setTimeout(r, 50))
    const finalSnap = manager.getSnapshot()
    assert.equal(finalSnap.items[0]?.status, 'cancelled')
  })

  it('R3-01: 正常传输过程中原地替换同大小同 mtime 源文件，提交前完整性校验拦截并中止提交', async () => {
    const localDir = await makeTempDir('orca-sftp-r301-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r301-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })

    const remoteFile = path.join(remoteRoot, 'src', 'live.bin')
    const oldPayload = Buffer.alloc(160 * 1024, 0x41) // 'A'
    const newPayload = Buffer.alloc(160 * 1024, 0x42) // 'B'
    const fixedTime = new Date(1_750_000_000_000)

    await fs.promises.writeFile(remoteFile, oldPayload)
    await fs.promises.utimes(remoteFile, fixedTime, fixedTime)

    const adapter = new FakeRemoteTransferAdapter(remoteRoot, { chunkDelayMs: 20 })
    const manager = new TransferManager({ maxConcurrent: 1 })
    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter,
      sourcePaths: ['/src/live.bin'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })

    // 不暂停：等待已读取部分旧数据后，直接原地替换源文件且保持相同大小与秒级 mtime
    await waitForQueueIdle(manager, (s) => {
      const t = s.items[0]
      return Boolean(t && t.transferredBytes > 0 && t.transferredBytes < t.totalBytes)
    })
    await fs.promises.writeFile(remoteFile, newPayload)
    await fs.promises.utimes(remoteFile, fixedTime, fixedTime)

    // 必须被提交前完整性校验拦截为 error，绝不能提交损坏的拼接文件
    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(done.errorCount, 1)
    assert.equal(done.completedCount, 0)
    assert.ok(done.items[0]?.error?.includes('完整性校验不一致'))
    await assert.rejects(() => fs.promises.stat(path.join(localDir, 'live.bin')), { code: 'ENOENT' })
  })

  it('R4-01: 超过 64 MiB（65 MiB）的大文件在传输期间原地变化，仍执行完整流式校验并拦截提交', async () => {
    const localDir = await makeTempDir('orca-sftp-r401-local-')
    const SIZE_65_MIB = 65 * 1024 * 1024
    const CHUNK_SIZE = 1024 * 1024 // 1 MiB chunks，纯内存生成，无需占用真实远程磁盘
    const fixedMtime = 1_750_000_000_000
    let version: 'A' | 'B' = 'A'
    let readCallCount = 0

    const virtual65MiBAdapter: RemoteTransferAdapter = {
      listDir: async () => [],
      stat: async (remotePath) => ({
        name: path.posix.basename(remotePath),
        path: remotePath,
        isDirectory: false,
        size: SIZE_65_MIB,
        mtimeMs: fixedMtime
      }),
      exists: async () => true,
      mkdir: async () => undefined,
      renameRaw: async () => undefined,
      deleteFile: async () => undefined,
      createWriteStream: () => {
        throw new Error('not used')
      },
      createReadStream: () => {
        readCallCount += 1
        const isFirstTransfer = readCallCount === 1
        let sent = 0
        const bufA = Buffer.alloc(CHUNK_SIZE, 0x41)
        const bufB = Buffer.alloc(CHUNK_SIZE, 0x42)
        return new Readable({
          read() {
            if (sent >= SIZE_65_MIB) {
              this.push(null)
              return
            }
            // 首次传输过半时模拟远程源文件被原地替换为同大小同 mtime 的 B 版本
            if (isFirstTransfer && sent >= 10 * CHUNK_SIZE) {
              version = 'B'
            }
            const remaining = SIZE_65_MIB - sent
            const base = version === 'A' ? bufA : bufB
            const slice = remaining >= CHUNK_SIZE ? base : base.subarray(0, remaining)
            sent += slice.length
            this.push(slice)
          }
        })
      }
    }

    const manager = new TransferManager({ maxConcurrent: 1 })
    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter: virtual65MiBAdapter,
      sourcePaths: ['/big/release-65m.bin'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })

    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0, 15_000)
    assert.equal(done.errorCount, 1)
    assert.equal(done.completedCount, 0)
    assert.ok(done.items[0]?.error?.includes('完整性校验不一致'))
    await assert.rejects(() => fs.promises.stat(path.join(localDir, 'release-65m.bin')), { code: 'ENOENT' })
  })

  it('R4-02: 文件流结束后进入完整性校验阶段时取消任务能立即中止校验并清理 .part', async () => {
    const localDir = await makeTempDir('orca-sftp-r402-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r402-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })

    const remoteFile = path.join(remoteRoot, 'src', 'verify-cancel.bin')
    await fs.promises.writeFile(remoteFile, Buffer.alloc(128 * 1024, 0x61))

    const baseAdapter = new FakeRemoteTransferAdapter(remoteRoot)
    let readCount = 0
    let verifyStartedResolve!: () => void
    const verifyStarted = new Promise<void>((r) => {
      verifyStartedResolve = r
    })

    const slowVerifyAdapter: RemoteTransferAdapter = {
      listDir: (p) => baseAdapter.listDir(p),
      stat: (p) => baseAdapter.stat(p),
      exists: (p) => baseAdapter.exists(p),
      mkdir: (p) => baseAdapter.mkdir(p),
      renameRaw: (o, n) => baseAdapter.renameRaw(o, n),
      deleteFile: (p) => baseAdapter.deleteFile(p),
      createWriteStream: (p, o) => baseAdapter.createWriteStream(p, o),
      createReadStream: (p, o) => {
        readCount += 1
        if (readCount === 1) {
          return baseAdapter.createReadStream(p, o)
        }
        // 第 2 次读取即提交前完整性校验阶段：人为放慢以便测试取消
        verifyStartedResolve()
        const slow = new Transform({
          transform(chunk, _enc, cb) {
            setTimeout(() => cb(null, chunk), 150)
          }
        })
        baseAdapter.createReadStream(p, o).pipe(slow)
        return slow
      }
    }

    const manager = new TransferManager({ maxConcurrent: 1 })
    const snap0 = await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter: slowVerifyAdapter,
      sourcePaths: ['/src/verify-cancel.bin'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })
    const taskId = snap0.items[0].id

    // 等到 streamToPart 已结束并进入完整性校验阶段后立即取消
    await verifyStarted
    manager.cancel(taskId)

    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(done.items[0]?.status, 'cancelled')
    assert.equal(done.completedCount, 0)
    await assert.rejects(() => fs.promises.stat(path.join(localDir, 'verify-cancel.bin')), { code: 'ENOENT' })
    await assert.rejects(() => fs.promises.stat(path.join(localDir, 'verify-cancel.bin.orca-sftp.part')), {
      code: 'ENOENT'
    })
  })

  it('R5-01: 取消空文件（0 字节）覆盖传输不会覆盖已有目标文件', async () => {
    const localDir = await makeTempDir('orca-sftp-r501-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r501-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })

    // 本地已有 8 字节文件，远程有同名 0 字节空文件
    const targetFile = path.join(localDir, 'keep.txt')
    await fs.promises.writeFile(targetFile, '12345678', 'utf8')
    await fs.promises.writeFile(path.join(remoteRoot, 'src', 'keep.txt'), '', 'utf8')

    const baseAdapter = new FakeRemoteTransferAdapter(remoteRoot)
    const manager = new TransferManager({ maxConcurrent: 1 })
    const snap0 = await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter: baseAdapter,
      sourcePaths: ['/src/keep.txt'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })
    // 入队后立即取消
    manager.cancel(snap0.items[0].id)

    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(done.items[0]?.status, 'cancelled')
    assert.equal(done.completedCount, 0)
    // 原文件 8 字节必须完好无损
    assert.equal(await fs.promises.readFile(targetFile, 'utf8'), '12345678')
  })

  it('R5-02: 完整性校验读取权限失败时明确提示无法读取校验，而非误报内容发生变化', async () => {
    const localDir = await makeTempDir('orca-sftp-r502-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r502-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })
    await fs.promises.writeFile(path.join(remoteRoot, 'src', 'app.bin'), Buffer.alloc(32 * 1024, 0x77))

    const baseAdapter = new FakeRemoteTransferAdapter(remoteRoot)
    let readCount = 0
    const denyVerifyAdapter: RemoteTransferAdapter = {
      listDir: (p) => baseAdapter.listDir(p),
      stat: (p) => baseAdapter.stat(p),
      exists: (p) => baseAdapter.exists(p),
      mkdir: (p) => baseAdapter.mkdir(p),
      renameRaw: (o, n) => baseAdapter.renameRaw(o, n),
      deleteFile: (p) => baseAdapter.deleteFile(p),
      createWriteStream: (p, o) => baseAdapter.createWriteStream(p, o),
      createReadStream: (p, o) => {
        readCount += 1
        if (readCount === 1) return baseAdapter.createReadStream(p, o)
        const broken = new Readable({
          read() {
            this.destroy(new Error('Permission denied (EACCES)'))
          }
        })
        return broken
      }
    }

    const manager = new TransferManager({ maxConcurrent: 1 })
    await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter: denyVerifyAdapter,
      sourcePaths: ['/src/app.bin'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })

    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(done.errorCount, 1)
    assert.ok(done.items[0]?.error?.includes('无法读取文件进行完整性校验'))
    assert.ok(done.items[0]?.error?.includes('Permission denied'))
    assert.equal(done.items[0]?.error?.includes('内容已发生变化'), false)
  })

  it('R6-04 & R6-05: 续传前校验阶段暴露 verifying 进度，且支持主动取消立即中断', async () => {
    const localDir = await makeTempDir('orca-sftp-r605-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r605-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })
    await fs.promises.writeFile(path.join(remoteRoot, 'src', 'resume-verify.bin'), Buffer.alloc(256 * 1024, 0x55))

    const baseAdapter = new FakeRemoteTransferAdapter(remoteRoot)
    let readCount = 0
    let preVerifyStartedResolve!: () => void
    const preVerifyStarted = new Promise<void>((r) => {
      preVerifyStartedResolve = r
    })

    const adapter: RemoteTransferAdapter = {
      listDir: (p) => baseAdapter.listDir(p),
      stat: (p) => baseAdapter.stat(p),
      exists: (p) => baseAdapter.exists(p),
      mkdir: (p) => baseAdapter.mkdir(p),
      renameRaw: (o, n) => baseAdapter.renameRaw(o, n),
      deleteFile: (p) => baseAdapter.deleteFile(p),
      createWriteStream: (p, o) => baseAdapter.createWriteStream(p, o),
      createReadStream: (p, o) => {
        readCount += 1
        // 第 1 次读取：正常慢速流，便于暂停
        if (readCount === 1) {
          const slow = new Transform({
            transform(chunk, _enc, cb) {
              setTimeout(() => cb(null, chunk), 35)
            }
          })
          baseAdapter.createReadStream(p, o).pipe(slow)
          return slow
        }
        // 第 2 次读取：恢复后的续传前前缀校验阶段，放慢以验证 verifying 状态与主动取消
        preVerifyStartedResolve()
        const slowVerify = new Transform({
          transform(chunk, _enc, cb) {
            setTimeout(() => cb(null, chunk), 150)
          }
        })
        baseAdapter.createReadStream(p, o).pipe(slowVerify)
        return slowVerify
      }
    }

    let sawVerifyingPhase = false
    const manager = new TransferManager({
      maxConcurrent: 1,
      onSnapshot: (snap) => {
        const it = snap.items[0]
        if (it?.status === 'active' && it.phase === 'verifying') {
          sawVerifyingPhase = true
        }
      }
    })

    const snap0 = await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter,
      sourcePaths: ['/src/resume-verify.bin'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })
    const taskId = snap0.items[0].id

    // 等待写入部分字节后暂停
    await waitForQueueIdle(manager, (s) => (s.items[0]?.transferredBytes ?? 0) > 0)
    manager.pause(taskId)
    await waitForQueueIdle(manager, (s) => s.items[0]?.status === 'paused')

    // 恢复任务进入续传前校验阶段后立即取消
    manager.resume(taskId)
    await preVerifyStarted
    manager.cancel(taskId)

    const done = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(sawVerifyingPhase, true, '校验阶段应向前端上报 phase=verifying')
    assert.equal(done.items[0]?.status, 'cancelled')
    await assert.rejects(() => fs.promises.stat(path.join(localDir, 'resume-verify.bin.orca-sftp.part')), {
      code: 'ENOENT'
    })
  })

  it('R7-03: 续传前校验读取异常时保留原有 .part 与进度，后续重试可正常断点续传完成', async () => {
    const localDir = await makeTempDir('orca-sftp-r703-local-')
    const remoteRoot = await makeTempDir('orca-sftp-r703-remote-')
    await fs.promises.mkdir(path.join(remoteRoot, 'src'), { recursive: true })
    const content = Buffer.alloc(192 * 1024, 0x42)
    await fs.promises.writeFile(path.join(remoteRoot, 'src', 'keep-progress.bin'), content)

    const baseAdapter = new FakeRemoteTransferAdapter(remoteRoot)
    let readCount = 0
    const adapter: RemoteTransferAdapter = {
      listDir: (p) => baseAdapter.listDir(p),
      stat: (p) => baseAdapter.stat(p),
      exists: (p) => baseAdapter.exists(p),
      mkdir: (p) => baseAdapter.mkdir(p),
      renameRaw: (o, n) => baseAdapter.renameRaw(o, n),
      deleteFile: (p) => baseAdapter.deleteFile(p),
      createWriteStream: (p, o) => baseAdapter.createWriteStream(p, o),
      createReadStream: (p, o) => {
        readCount += 1
        if (readCount === 1) {
          const slow = new Transform({
            transform(chunk, _enc, cb) {
              setTimeout(() => cb(null, chunk), 35)
            }
          })
          baseAdapter.createReadStream(p, o).pipe(slow)
          return slow
        }
        // 第 2 次读取：首次恢复时的续传前校验，模拟临时网络/权限错误
        if (readCount === 2) {
          return new Readable({
            read() {
              this.destroy(new Error('Temporary network error'))
            }
          })
        }
        return baseAdapter.createReadStream(p, o)
      }
    }

    const manager = new TransferManager({ maxConcurrent: 1 })
    const snap0 = await manager.enqueue({
      direction: 'download',
      hostId: 'h1',
      hostName: 'prod',
      adapter,
      sourcePaths: ['/src/keep-progress.bin'],
      targetDir: localDir,
      conflictResolution: 'overwrite'
    })
    const taskId = snap0.items[0].id

    await waitForQueueIdle(manager, (s) => (s.items[0]?.transferredBytes ?? 0) > 0)
    manager.pause(taskId)
    const pausedSnap = await waitForQueueIdle(manager, (s) => s.items[0]?.status === 'paused')
    const savedBytes = pausedSnap.items[0].transferredBytes
    assert.ok(savedBytes > 0 && savedBytes < content.length)

    // 首次恢复：续传前校验读取失败 -> 报错但必须保留 .part 和进度
    manager.resume(taskId)
    const errSnap = await waitForQueueIdle(manager, (s) => s.items[0]?.status === 'error')
    assert.ok(errSnap.items[0]?.error?.includes('续传前无法读取文件进行完整性校验'))
    assert.equal(errSnap.items[0]?.transferredBytes, savedBytes)
    const partStat = await fs.promises.stat(path.join(localDir, 'keep-progress.bin.orca-sftp.part'))
    assert.equal(partStat.size, savedBytes)

    // 再次重试：网络恢复后应基于已有 .part 续传并成功完成
    manager.retry(taskId)
    const doneSnap = await waitForQueueIdle(manager, (s) => s.activeCount === 0 && s.queuedCount === 0)
    assert.equal(doneSnap.completedCount, 1)
    const finalBuf = await fs.promises.readFile(path.join(localDir, 'keep-progress.bin'))
    assert.equal(Buffer.compare(finalBuf, content), 0)
  })
})
