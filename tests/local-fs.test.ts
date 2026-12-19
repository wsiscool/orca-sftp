import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  createFileLocal,
  getLocalHome,
  listLocalDir,
  mkdirLocal,
  readLocalText,
  renameLocal,
  startLocalTail,
  writeLocalText
} from '../src/worker/local-fs.ts'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-sftp-local-fs-'))
  tempDirs.push(dir)
  return dir
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('local-fs', () => {
  it('listLocalDir 正常排序列出目录，且目录不存在时支持 fallbackToHome 回退并带 notice', async () => {
    const dir = await makeTempDir()
    await fs.writeFile(path.join(dir, 'b.txt'), 'hello', 'utf8')
    await fs.writeFile(path.join(dir, 'a.txt'), 'world', 'utf8')
    await fs.mkdir(path.join(dir, 'z-dir'))

    const listed = await listLocalDir(dir)
    assert.equal(listed.path, path.resolve(dir))
    assert.deepEqual(
      listed.entries.map((e) => e.name),
      ['z-dir', 'a.txt', 'b.txt']
    )
    assert.equal(listed.entries[0].isDirectory, true)
    assert.equal(listed.notice, undefined)

    const missingDir = path.join(dir, 'non-existent-sub')
    await assert.rejects(() => listLocalDir(missingDir, false), { code: 'ENOENT' })

    const fallback = await listLocalDir(missingDir, true)
    assert.equal(fallback.path, getLocalHome())
    assert.equal(fallback.fallbackFrom, missingDir)
    assert.ok(fallback.notice && fallback.notice.includes(missingDir))
  })

  it('mkdirLocal、createFileLocal 与 renameLocal 防止静默覆盖并拒绝非法路径名', async () => {
    const dir = await makeTempDir()

    const createdDir = await mkdirLocal(dir, 'docs')
    assert.equal(createdDir, path.join(dir, 'docs'))
    await assert.rejects(() => mkdirLocal(dir, 'docs'), /目标已存在/)
    await assert.rejects(() => mkdirLocal(dir, '../escape'), /路径穿越/)

    const createdFile = await createFileLocal(dir, 'note.txt')
    assert.equal(createdFile, path.join(dir, 'note.txt'))
    await assert.rejects(() => createFileLocal(dir, 'note.txt'), /目标已存在/)

    const secondFile = await createFileLocal(dir, 'other.txt')
    // 重命名为已存在的文件时禁止静默覆盖
    await assert.rejects(() => renameLocal(secondFile, 'note.txt'), /目标已存在/)

    const renamed = await renameLocal(secondFile, 'renamed.txt')
    assert.equal(renamed, path.join(dir, 'renamed.txt'))
    const st = await fs.stat(renamed)
    assert.equal(st.isFile(), true)
  })

  it('readLocalText 校验体积上限与二进制文件拒绝', async () => {
    const dir = await makeTempDir()

    const normalFile = path.join(dir, 'hello.txt')
    await fs.writeFile(normalFile, 'line1\r\nline2\r\n', 'utf8')
    const payload = await readLocalText(normalFile, 16)
    assert.equal(payload.side, 'local')
    assert.equal(payload.content, 'line1\r\nline2\r\n')
    assert.equal(payload.lineEnding, 'crlf')

    // 超过 1 KB 限制
    const bigFile = path.join(dir, 'big.txt')
    await fs.writeFile(bigFile, 'x'.repeat(2048), 'utf8')
    await assert.rejects(() => readLocalText(bigFile, 1), /文件过大/)

    // 包含 NUL 字节的二进制文件
    const binFile = path.join(dir, 'data.bin')
    await fs.writeFile(binFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]))
    await assert.rejects(() => readLocalText(binFile, 16), /二进制/)
  })

  it('writeLocalText 按指定 lineEnding 保持换行符', async () => {
    const dir = await makeTempDir()
    const filePath = path.join(dir, 'config.ini')

    await writeLocalText(filePath, 'a=1\nb=2\n', 'crlf')
    const rawCrlf = await fs.readFile(filePath, 'utf8')
    assert.equal(rawCrlf, 'a=1\r\nb=2\r\n')

    await writeLocalText(filePath, 'a=1\r\nb=2\r\n', 'lf')
    const rawLf = await fs.readFile(filePath, 'utf8')
    assert.equal(rawLf, 'a=1\nb=2\n')
  })

  it('startLocalTail 支持初始行读取、增量追加与 stop 停止释放', async () => {
    const dir = await makeTempDir()
    const logPath = path.join(dir, 'app.log')
    await fs.writeFile(logPath, 'init-1\ninit-2\n', 'utf8')

    const received: string[] = []
    let endedReason: string | undefined

    const handle = await startLocalTail(
      logPath,
      (lines) => {
        received.push(...lines)
      },
      (reason) => {
        endedReason = reason
      }
    )

    try {
      assert.deepEqual(handle.initialLines, ['init-1', 'init-2'])

      await fs.appendFile(logPath, 'delta-1\ndelta-2\n', 'utf8')

      // 等待 watcher 或轮询（300ms）触发
      const deadline = Date.now() + 2500
      while (received.length < 2 && Date.now() < deadline) {
        await delay(50)
      }
      assert.deepEqual(received, ['delta-1', 'delta-2'])

      // 停止后再追加，不应再收到新行
      handle.stop()
      await fs.appendFile(logPath, 'after-stop\n', 'utf8')
      await delay(500)
      assert.deepEqual(received, ['delta-1', 'delta-2'])
      assert.equal(endedReason, undefined)
    } finally {
      handle.stop()
    }
  })

  it('R2-05 & R3-03: 快速编辑检测外部并发修改冲突并支持临时文件原子替换与强制覆盖', async () => {
    const dir = await makeTempDir()
    const cfgPath = path.join(dir, 'app.yml')
    await fs.writeFile(cfgPath, 'port: 8080\n', 'utf8')

    const opened = await readLocalText(cfgPath, 64)
    assert.ok(opened.contentHash)

    // 模拟外部程序在编辑期间修改文件
    await fs.writeFile(cfgPath, 'port: 9090\n', 'utf8')

    // 未开启 force 时必须拦截并抛 EDITOR_CONFLICT，原文件不被覆盖
    await assert.rejects(
      () => writeLocalText(cfgPath, 'port: 7070\n', 'lf', { expectedHash: opened.contentHash, force: false }),
      /EDITOR_CONFLICT:/
    )
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'port: 9090\n')

    // 用户确认强制覆盖后通过临时文件原子替换成功，且不残留 .tmp 文件
    const saved = await writeLocalText(cfgPath, 'port: 7070\n', 'lf', {
      expectedHash: opened.contentHash,
      force: true
    })
    assert.ok(saved.contentHash)
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'port: 7070\n')
    const leftovers = (await fs.readdir(dir)).filter((n) => n.includes('.orca-edit.'))
    assert.equal(leftovers.length, 0)
  })

  it('R8-01 & R8-03: 本地编辑期间原文件被删除或超过校验上限时抛出 EDITOR_CONFLICT，与远程行为一致', async () => {
    const dir = await makeTempDir()
    const cfgPath = path.join(dir, 'deleted.yml')
    await fs.writeFile(cfgPath, 'mode: prod\n', 'utf8')
    const opened = await readLocalText(cfgPath, 64)

    // 1) 编辑期间原文件被外部删除 -> 不得静默重建，抛 EDITOR_CONFLICT
    await fs.unlink(cfgPath)
    await assert.rejects(
      () => writeLocalText(cfgPath, 'mode: dev\n', 'lf', { expectedHash: opened.contentHash, force: false }),
      /EDITOR_CONFLICT:.*已.*删除或移动/
    )
    await assert.rejects(() => fs.stat(cfgPath), { code: 'ENOENT' })

    // 用户显式 force: true 确认后允许重新创建
    await writeLocalText(cfgPath, 'mode: dev\n', 'lf', { expectedHash: opened.contentHash, force: true })
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'mode: dev\n')

    // 2) 外部将文件扩写至超过 maxCheckKB 上限 -> 同样抛 EDITOR_CONFLICT（与远程 R3-02 一致）
    const opened2 = await readLocalText(cfgPath, 64)
    await fs.writeFile(cfgPath, Buffer.alloc(2 * 1024 + 10, 0x61))
    await assert.rejects(
      () =>
        writeLocalText(cfgPath, 'mode: small\n', 'lf', {
          expectedHash: opened2.contentHash,
          force: false,
          maxCheckKB: 2
        }),
      /EDITOR_CONFLICT:.*超过可校验大小上限/
    )
  })

  it('R9-02 & R9-04: 本地临时文件创建后写入遇 ENOSPC 磁盘满中断时，自动清理残缺临时文件且原文件完好', async () => {
    const dir = await makeTempDir()
    const cfgPath = path.join(dir, 'enospc.yml')
    await fs.writeFile(cfgPath, 'original: true\n', 'utf8')
    const opened = await readLocalText(cfgPath, 64)

    const origOpen = fs.open
    let createdTmpPath = ''
    ;(fs as unknown as { open: typeof fs.open }).open = (async (p: Parameters<typeof fs.open>[0], flags?: Parameters<typeof fs.open>[1], mode?: Parameters<typeof fs.open>[2]) => {
      const handle = await origOpen(p, flags, mode)
      if (String(p).includes('.orca-edit.')) {
        createdTmpPath = String(p)
        handle.writeFile = async () => {
          throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
        }
      }
      return handle
    }) as typeof fs.open

    try {
      await assert.rejects(
        () =>
          writeLocalText(cfgPath, 'updated: true\n', 'lf', {
            expectedHash: opened.contentHash,
            force: false
          }),
        /no space left on device/
      )
    } finally {
      ;(fs as unknown as { open: typeof fs.open }).open = origOpen
    }

    assert.ok(createdTmpPath, '应实际触发临时文件创建')
    // 原文件未被破坏
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'original: true\n')
    // 残缺临时文件必须已被清理干净
    const leftovers = (await fs.readdir(dir)).filter((n) => n.includes('.orca-edit.'))
    assert.equal(leftovers.length, 0)
  })

  it('R10-01: 本地 recreate 模式在目标已被其他程序恢复时拒绝覆盖，目标确实不存在时正常重建', async () => {
    const dir = await makeTempDir()
    const cfgPath = path.join(dir, 'recreate.yml')
    await fs.writeFile(cfgPath, 'restored-by-other: true\n', 'utf8')

    // 目标已经重新存在 -> recreate 必须拒绝覆盖并抛 EDITOR_CONFLICT
    await assert.rejects(
      () => writeLocalText(cfgPath, 'my-edit: true\n', 'lf', { recreate: true, force: false }),
      /EDITOR_CONFLICT:.*已被其他程序重新创建/
    )
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'restored-by-other: true\n')

    // 目标不存在时 -> recreate 正常创建且不残留临时文件
    await fs.unlink(cfgPath)
    await writeLocalText(cfgPath, 'my-edit: true\n', 'lf', { recreate: true, force: false })
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'my-edit: true\n')
    const leftovers = (await fs.readdir(dir)).filter((n) => n.includes('.orca-edit.'))
    assert.equal(leftovers.length, 0)
  })

  it('R10-02: 本地临时文件 close() 刷盘失败时禁止继续替换原文件并清理临时文件', async () => {
    const dir = await makeTempDir()
    const cfgPath = path.join(dir, 'close-fail.yml')
    await fs.writeFile(cfgPath, 'safe: true\n', 'utf8')
    const opened = await readLocalText(cfgPath, 64)

    const origOpen = fs.open
    ;(fs as unknown as { open: typeof fs.open }).open = (async (
      p: Parameters<typeof fs.open>[0],
      flags?: Parameters<typeof fs.open>[1],
      mode?: Parameters<typeof fs.open>[2]
    ) => {
      const handle = await origOpen(p, flags, mode)
      if (String(p).includes('.orca-edit.')) {
        const origClose = handle.close.bind(handle)
        handle.close = async () => {
          await origClose()
          throw Object.assign(new Error('i/o error on close'), { code: 'EIO' })
        }
      }
      return handle
    }) as typeof fs.open

    try {
      await assert.rejects(
        () =>
          writeLocalText(cfgPath, 'new-content: true\n', 'lf', {
            expectedHash: opened.contentHash,
            force: false
          }),
        /i\/o error on close/
      )
    } finally {
      ;(fs as unknown as { open: typeof fs.open }).open = origOpen
    }

    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'safe: true\n')
    const leftovers = (await fs.readdir(dir)).filter((n) => n.includes('.orca-edit.'))
    assert.equal(leftovers.length, 0)
  })

  it('R11-01 & R11-02: 文件系统不支持硬链接时，recreate 降级路径仍通过 wx 排他创建防止覆盖刚恢复的文件', async () => {
    const dir = await makeTempDir()
    const cfgPath = path.join(dir, 'no-link-recreate.yml')

    const origLink = fs.link
    ;(fs as unknown as { link: typeof fs.link }).link = (async () => {
      // 模拟：目标在初始检查时不存在，但在 link 失败降级瞬间已被外部程序重新恢复
      await fs.writeFile(cfgPath, 'concurrently-restored: true\n', 'utf8')
      throw Object.assign(new Error('operation not supported'), { code: 'EOPNOTSUPP' })
    }) as typeof fs.link

    try {
      await assert.rejects(
        () => writeLocalText(cfgPath, 'my-recreate: true\n', 'lf', { recreate: true, force: false }),
        /EDITOR_CONFLICT:.*已被其他程序重新创建/
      )
    } finally {
      ;(fs as unknown as { link: typeof fs.link }).link = origLink
    }

    // 刚恢复的文件必须完好无损，且临时文件已清理
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'concurrently-restored: true\n')
    const leftovers = (await fs.readdir(dir)).filter((n) => n.includes('.orca-edit.'))
    assert.equal(leftovers.length, 0)
  })

  it('R12-01 & R12-02: 排他写入失败瞬间目标路径被外部替换为新文件时，清理前校验 dev/ino 不误删外部新文件', async () => {
    const dir = await makeTempDir()
    const cfgPath = path.join(dir, 'replaced-on-fail.yml')
    const otherTmp = path.join(dir, 'external-replacement.yml')

    const origLink = fs.link
    const origOpen = fs.open
    ;(fs as unknown as { link: typeof fs.link }).link = (async () => {
      throw Object.assign(new Error('operation not supported'), { code: 'EOPNOTSUPP' })
    }) as typeof fs.link
    ;(fs as unknown as { open: typeof fs.open }).open = (async (
      p: Parameters<typeof fs.open>[0],
      flags?: Parameters<typeof fs.open>[1],
      mode?: Parameters<typeof fs.open>[2]
    ) => {
      const handle = await origOpen(p, flags, mode)
      if (String(p) === cfgPath) {
        const origClose = handle.close.bind(handle)
        handle.writeFile = async () => {
          throw Object.assign(new Error('disk write failed'), { code: 'EIO' })
        }
        handle.close = async () => {
          await origClose()
          // 模拟：写入失败关闭句柄后、清理执行前的瞬间，外部程序把新文件替换到了 cfgPath
          await fs.writeFile(otherTmp, 'brand-new-external: true\n', 'utf8')
          await fs.rename(otherTmp, cfgPath)
        }
      }
      return handle
    }) as typeof fs.open

    try {
      await assert.rejects(
        () => writeLocalText(cfgPath, 'my-recreate: true\n', 'lf', { recreate: true, force: false }),
        /disk write failed/
      )
    } finally {
      ;(fs as unknown as { link: typeof fs.link }).link = origLink
      ;(fs as unknown as { open: typeof fs.open }).open = origOpen
    }

    // 外部替换的新文件绝不可被误删
    assert.equal(await fs.readFile(cfgPath, 'utf8'), 'brand-new-external: true\n')
    const leftovers = (await fs.readdir(dir)).filter((n) => n.includes('.orca-edit.'))
    assert.equal(leftovers.length, 0)
  })
})
