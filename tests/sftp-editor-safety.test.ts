import crypto from 'node:crypto'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import type { Client, SFTPWrapper } from 'ssh2'
import { SftpConnection } from '../src/worker/sftp-client.ts'
import type { HostProfile } from '../src/shared/types.ts'

const TEST_HOST: HostProfile = {
  id: 'manual:test',
  name: 'test-host',
  hostname: '127.0.0.1',
  port: 22,
  username: 'root',
  source: 'manual',
  authType: 'password'
}

function createMockSftpConnection(options: {
  remoteSize: number
  remoteContent?: string
  remoteDeleted?: boolean
  restoreTargetAfterWrite?: string
  mutateContentAfterWrite?: string
  remoteMode?: number
  remoteUid?: number
  remoteGid?: number
  tmpUid?: number
  tmpGid?: number
  lstatError?: Error
  chmodError?: Error
  chownError?: Error
  writeStreamOpenError?: Error
  truncateWriteBytes?: number
  isSymlink?: boolean
  symlinkTarget?: string
  realpathError?: Error
}) {
  const client = new EventEmitter() as unknown as Client
  const sftpEmitter = new EventEmitter()
  const unlinkedPaths: string[] = []
  const renamedPairs: Array<[string, string]> = []
  const writeStreamCalls: Array<{ path: string; options: unknown }> = []
  const opOrder: string[] = []
  const writtenBuffers = new Map<string, Buffer>()
  let currentRemoteContent = options.remoteContent ?? 'existing-content'
  let currentRemoteSize = options.remoteContent !== undefined ? Buffer.byteLength(options.remoteContent, 'utf8') : options.remoteSize
  let isRemoteDeleted = Boolean(options.remoteDeleted)

  const makeNotFound = () => Object.assign(new Error('No such file'), { code: 2 })

  const sftp = Object.assign(sftpEmitter, {
    lstat: (_p: string, cb: (err: Error | null, stats?: unknown) => void) => {
      if (options.lstatError) {
        cb(options.lstatError)
        return
      }
      if (isRemoteDeleted) {
        cb(makeNotFound())
        return
      }
      cb(null, {
        size: currentRemoteSize,
        mtime: 1_750_000_000,
        mode: options.isSymlink ? 0o120777 : options.remoteMode ?? 0o100600,
        uid: options.remoteUid,
        gid: options.remoteGid,
        isDirectory: () => false,
        isSymbolicLink: () => Boolean(options.isSymlink)
      })
    },
    realpath: (_p: string, cb: (err: Error | null, absPath?: string) => void) => {
      if (options.realpathError) {
        cb(options.realpathError)
        return
      }
      cb(null, options.symlinkTarget ?? _p)
    },
    stat: (p: string, cb: (err: Error | null, stats?: unknown) => void) => {
      const isTmp = p.includes('.orca-edit.')
      if (!isTmp && isRemoteDeleted) {
        cb(makeNotFound())
        return
      }
      const tmpBuf = writtenBuffers.get(p)
      cb(null, {
        size: isTmp && tmpBuf !== undefined ? tmpBuf.length : currentRemoteSize,
        mtime: 1_750_000_000,
        mode: options.remoteMode ?? 0o100600,
        uid: isTmp ? (options.tmpUid ?? options.remoteUid) : options.remoteUid,
        gid: isTmp ? (options.tmpGid ?? options.remoteGid) : options.remoteGid,
        isDirectory: () => false,
        isSymbolicLink: () => false
      })
    },
    createReadStream: (p: string) => {
      const pt = new PassThrough()
      const data = writtenBuffers.get(p) ?? Buffer.from(currentRemoteContent, 'utf8')
      process.nextTick(() => {
        pt.end(data)
      })
      return pt
    },
    createWriteStream: (p: string, opts?: unknown) => {
      writeStreamCalls.push({ path: p, options: opts })
      if (options.writeStreamOpenError) {
        const err = options.writeStreamOpenError
        return new Writable({
          write(_chunk, _enc, cb) {
            cb(err)
          }
        })
      }
      const chunks: Buffer[] = []
      const w = new Writable({
        write(chunk, _enc, cb) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          chunks.push(buf)
          const merged = Buffer.concat(chunks)
          const stored =
            options.truncateWriteBytes !== undefined
              ? merged.subarray(0, options.truncateWriteBytes)
              : merged
          writtenBuffers.set(p, stored)
          // R8-02 测试钩子：在临时文件写入期间模拟远程原文件被其他程序并发修改
          if (options.mutateContentAfterWrite !== undefined) {
            currentRemoteContent = options.mutateContentAfterWrite
            currentRemoteSize = Buffer.byteLength(options.mutateContentAfterWrite, 'utf8')
          }
          // R10-01 测试钩子：在 recreate 写入临时文件期间模拟原文件被其他程序重新恢复
          if (options.restoreTargetAfterWrite !== undefined) {
            isRemoteDeleted = false
            currentRemoteContent = options.restoreTargetAfterWrite
            currentRemoteSize = Buffer.byteLength(options.restoreTargetAfterWrite, 'utf8')
          }
          cb()
        }
      })
      process.nextTick(() => w.emit('open', 1))
      return w
    },
    chown: (_p: string, _uid: number, _gid: number, cb: (err?: Error | null) => void) => {
      opOrder.push('chown')
      cb(options.chownError ?? null)
    },
    chmod: (_p: string, _mode: number, cb: (err?: Error | null) => void) => {
      opOrder.push('chmod')
      cb(options.chmodError ?? null)
    },
    rename: (oldPath: string, newPath: string, cb: (err?: Error | null) => void) => {
      renamedPairs.push([oldPath, newPath])
      cb(null)
    },
    unlink: (p: string, cb: (err?: Error | null) => void) => {
      unlinkedPaths.push(p)
      cb(null)
    },
    end: () => undefined
  }) as unknown as SFTPWrapper

  const conn = new SftpConnection(TEST_HOST, client, sftp)
  return { conn, unlinkedPaths, renamedPairs, writeStreamCalls, opOrder }
}

describe('sftp-editor-safety', () => {
  it('R3-02: 远程文件超过可校验体积上限时抛出 EDITOR_CONFLICT 且不写入原文件', async () => {
    const { conn, renamedPairs } = createMockSftpConnection({
      remoteSize: 1024 * 1024 + 1
    })

    await assert.rejects(
      () =>
        conn.writeText('/etc/app.conf', 'updated', 'lf', {
          expectedHash: 'deadbeef',
          force: false,
          maxCheckKB: 1024
        }),
      /EDITOR_CONFLICT:/
    )
    assert.equal(renamedPairs.length, 0)
  })

  it('R4-03: 远程 writeText 恢复原文件权限 chmod 失败时中止提交并清理临时文件', async () => {
    const { conn, unlinkedPaths, renamedPairs } = createMockSftpConnection({
      remoteSize: 16,
      remoteMode: 0o100600,
      chmodError: new Error('Operation not permitted')
    })

    await assert.rejects(
      () =>
        conn.writeText('/etc/secret.env', 'TOKEN=123', 'lf', {
          force: true
        }),
      /恢复原文件权限失败/
    )
    assert.equal(renamedPairs.length, 0, 'chmod 失败后绝不可提交临时文件覆盖原文件')
    assert.equal(unlinkedPaths.length, 1, 'chmod 失败后必须清理临时文件')
    assert.ok(unlinkedPaths[0].includes('.orca-edit.'))
  })

  it('R5: 远程 writeText 使用 { flags: wx, mode: 0o600 } 创建临时文件，且编辑符号链接时写入真实目标保留软链接', async () => {
    const { conn, renamedPairs, writeStreamCalls } = createMockSftpConnection({
      remoteSize: 16,
      remoteMode: 0o100640,
      isSymlink: true,
      symlinkTarget: '/var/real/app.conf'
    })

    await conn.writeText('/etc/app.conf', 'key=val', 'lf', { force: true })

    assert.equal(writeStreamCalls.length, 1)
    assert.ok(writeStreamCalls[0].path.startsWith('/var/real/.app.conf.orca-edit.'))
    assert.deepEqual(writeStreamCalls[0].options, { flags: 'wx', mode: 0o600 })
    assert.equal(renamedPairs.length, 1)
    assert.equal(renamedPairs[0][1], '/var/real/app.conf')
  })

  it('R6-01: 符号链接 realpath 解析失败时中止保存，禁止替换原软链接路径', async () => {
    const { conn, renamedPairs, writeStreamCalls } = createMockSftpConnection({
      remoteSize: 16,
      remoteMode: 0o100640,
      isSymlink: true,
      realpathError: new Error('No such file')
    })

    await assert.rejects(
      () => conn.writeText('/etc/broken.conf', 'key=val', 'lf', { force: true }),
      /无法解析符号链接真实目标路径/
    )
    assert.equal(writeStreamCalls.length, 0)
    assert.equal(renamedPairs.length, 0)
  })

  it('R6-02 & R6-06: chown 失败且实际 uid/gid 不一致时中止提交；正常恢复顺序为先 chown 后 chmod', async () => {
    // 1) chown 失败且临时文件属主（0:0）与原文件（1001:1001）不一致 -> 必须中止提交
    const permErr = Object.assign(new Error('Permission denied'), { code: 3 })
    const mismatchCase = createMockSftpConnection({
      remoteSize: 16,
      remoteMode: 0o100640,
      remoteUid: 1001,
      remoteGid: 1001,
      tmpUid: 0,
      tmpGid: 0,
      chownError: permErr
    })
    await assert.rejects(
      () => mismatchCase.conn.writeText('/etc/app.yml', 'port: 8080', 'lf', { force: true }),
      /恢复原文件所有者失败/
    )
    assert.equal(mismatchCase.renamedPairs.length, 0)
    assert.equal(mismatchCase.unlinkedPaths.length, 1)

    // 2) 正常情况下先执行 chown 再执行 chmod
    const okCase = createMockSftpConnection({
      remoteSize: 16,
      remoteMode: 0o104755,
      remoteUid: 1001,
      remoteGid: 1001,
      tmpUid: 1001,
      tmpGid: 1001
    })
    await okCase.conn.writeText('/etc/app.yml', 'port: 8080', 'lf', { force: true })
    assert.deepEqual(okCase.opOrder, ['chown', 'chmod'])
    assert.equal(okCase.renamedPairs.length, 1)
  })

  it('R6-03: 临时文件 wx 创建失败（EEXIST）时禁止删除不属于当前任务的文件', async () => {
    const eexist = Object.assign(new Error('File already exists'), { code: 'EEXIST' })
    const { conn, unlinkedPaths, renamedPairs } = createMockSftpConnection({
      remoteSize: 16,
      remoteMode: 0o100600,
      writeStreamOpenError: eexist
    })

    await assert.rejects(
      () => conn.writeText('/etc/app.conf', 'key=val', 'lf', { force: true }),
      /File already exists/
    )
    assert.equal(renamedPairs.length, 0)
    assert.equal(unlinkedPaths.length, 0, '未成功创建临时文件时绝不可删除该路径')
  })

  it('R7-01: lstat 文件类型检测发生非 ENOENT 异常时禁止保存，绝不吞异常绕过软链接保护', async () => {
    const permErr = Object.assign(new Error('Permission denied'), { code: 3 })
    const { conn, renamedPairs, writeStreamCalls } = createMockSftpConnection({
      remoteSize: 16,
      lstatError: permErr
    })

    await assert.rejects(
      () => conn.writeText('/etc/app.conf', 'key=val', 'lf', { force: true }),
      /无法检测目标文件类型/
    )
    assert.equal(writeStreamCalls.length, 0)
    assert.equal(renamedPairs.length, 0)
  })

  it('R7-02: 写入流提前关闭导致临时文件不完整时，提交前完整性校验拦截并清理临时文件', async () => {
    const { conn, renamedPairs, unlinkedPaths } = createMockSftpConnection({
      remoteSize: 16,
      remoteMode: 0o100640,
      truncateWriteBytes: 4 // 仅写入 4 字节即关闭，模拟半截截断
    })

    await assert.rejects(
      () => conn.writeText('/etc/app.conf', 'full-config-content=true', 'lf', { force: true }),
      /临时文件写入不完整/
    )
    assert.equal(renamedPairs.length, 0, '不完整临时文件绝不可覆盖原文件')
    assert.equal(unlinkedPaths.length, 1, '拦截后应清理残缺临时文件')
  })

  it('R8-01: 远程编辑期间原文件被删除时抛出 EDITOR_CONFLICT，force: true 时才重新创建', async () => {
    const expectedHash = crypto.createHash('sha256').update('old-content').digest('hex')
    const { conn, renamedPairs, writeStreamCalls } = createMockSftpConnection({
      remoteSize: 0,
      remoteDeleted: true
    })

    await assert.rejects(
      () => conn.writeText('/etc/removed.conf', 'new-content', 'lf', { expectedHash, force: false }),
      /EDITOR_CONFLICT:.*已被删除或移动/
    )
    assert.equal(writeStreamCalls.length, 0)
    assert.equal(renamedPairs.length, 0)

    // 显式 force: true 确认后允许重新创建
    await conn.writeText('/etc/removed.conf', 'new-content', 'lf', { expectedHash, force: true })
    assert.equal(renamedPairs.length, 1)
    assert.equal(renamedPairs[0][1], '/etc/removed.conf')
  })

  it('R8-02: 远程临时文件写入后提交前原文件被并发修改，二次版本检查拦截并清理临时文件', async () => {
    const initialContent = 'version=1'
    const expectedHash = crypto.createHash('sha256').update(initialContent).digest('hex')
    const { conn, renamedPairs, unlinkedPaths } = createMockSftpConnection({
      remoteSize: initialContent.length,
      remoteContent: initialContent,
      mutateContentAfterWrite: 'version=2-by-other-ops',
      remoteMode: 0o100644
    })

    await assert.rejects(
      () => conn.writeText('/etc/service.conf', 'version=my-edit', 'lf', { expectedHash, force: false }),
      /EDITOR_CONFLICT:.*保存期间已被其他程序修改/
    )
    assert.equal(renamedPairs.length, 0, '保存期间并发修改后绝不可提交覆盖')
    assert.equal(unlinkedPaths.length, 1, '拦截后必须清理当前任务创建的临时文件')
  })

  it('R10-01: 远程 recreate 模式在写入期间目标被其他程序重新创建时拒绝覆盖并清理临时文件', async () => {
    const { conn, renamedPairs, unlinkedPaths } = createMockSftpConnection({
      remoteSize: 0,
      remoteDeleted: true,
      restoreTargetAfterWrite: 'restored-by-other-ops'
    })

    await assert.rejects(
      () => conn.writeText('/etc/restored.conf', 'my-recreate-content', 'lf', { recreate: true, force: false }),
      /EDITOR_CONFLICT:.*已被其他程序重新创建/
    )
    assert.equal(renamedPairs.length, 0, '目标已重新存在时 recreate 绝不可覆盖')
    assert.equal(unlinkedPaths.length, 1, '拦截后必须清理当前任务创建的临时文件')
  })
})
