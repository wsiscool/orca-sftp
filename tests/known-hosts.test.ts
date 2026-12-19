import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  computeSha256Fingerprint,
  formatKnownHostTarget,
  replaceKnownHostKey,
  trustKnownHostKey,
  verifyKnownHostKey
} from '../src/worker/known-hosts.ts'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-sftp-known-hosts-'))
  tempDirs.push(dir)
  return dir
}

function makeHashedToken(target: string, saltBytes = Buffer.from('0123456789abcdef')): string {
  const hmac = crypto.createHmac('sha1', saltBytes).update(target).digest('base64')
  return `|1|${saltBytes.toString('base64')}|${hmac}`
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('known-hosts', () => {
  const keyA = Buffer.from('fake-ssh-ed25519-public-key-A')
  const keyB = Buffer.from('fake-ssh-ed25519-public-key-B')
  const keyC = Buffer.from('fake-ssh-ed25519-public-key-C')

  it('formatKnownHostTarget 正确格式化标准主机、[host]:port 与 hostKeyAlias', () => {
    assert.equal(formatKnownHostTarget('Example.COM', 22), 'example.com')
    assert.equal(formatKnownHostTarget('192.168.1.50', 2222), '[192.168.1.50]:2222')
    assert.equal(formatKnownHostTarget('192.168.1.50', 2222, 'PLC-Device-01'), 'plc-device-01')
  })

  it('检测 unknown、标准主机 match、[host]:port match、hashed match 与 mismatch', async () => {
    const dir = await makeTempDir()
    const khPath = path.join(dir, 'known_hosts')

    // 文件不存在 -> unknown
    const missingRes = await verifyKnownHostKey({
      hostname: '10.0.0.1',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(missingRes.status, 'unknown')
    assert.equal(missingRes.fingerprint, computeSha256Fingerprint(keyA))

    // 写入标准、带端口、hashed 三种条目
    const hashedHost = makeHashedToken('10.0.0.3')
    await fs.writeFile(
      khPath,
      [
        '# comment line',
        `10.0.0.1 ssh-ed25519 ${keyA.toString('base64')}`,
        `[10.0.0.2]:2222 ssh-ed25519 ${keyA.toString('base64')}`,
        `${hashedHost} ssh-ed25519 ${keyA.toString('base64')}`
      ].join('\n') + '\n',
      'utf8'
    )

    // 标准主机匹配
    const resPlain = await verifyKnownHostKey({
      hostname: '10.0.0.1',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(resPlain.status, 'match')

    // [host]:port 匹配
    const resPort = await verifyKnownHostKey({
      hostname: '10.0.0.2',
      port: 2222,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(resPort.status, 'match')
    assert.equal(resPort.hostKeyTarget, '[10.0.0.2]:2222')

    // hashed 条目匹配
    const resHashed = await verifyKnownHostKey({
      hostname: '10.0.0.3',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(resHashed.status, 'match')

    // 同主机不同公钥 -> mismatch 并返回 previousFingerprint
    const resMismatch = await verifyKnownHostKey({
      hostname: '10.0.0.3',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyB,
      knownHostsPath: khPath
    })
    assert.equal(resMismatch.status, 'mismatch')
    assert.equal(resMismatch.fingerprint, computeSha256Fingerprint(keyB))
    assert.equal(resMismatch.previousFingerprint, computeSha256Fingerprint(keyA))

    // 未记录的主机 -> unknown
    const resUnknown = await verifyKnownHostKey({
      hostname: '10.0.0.99',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(resUnknown.status, 'unknown')
  })

  it('trustKnownHostKey 追加信任后校验返回 match', async () => {
    const dir = await makeTempDir()
    const khPath = path.join(dir, 'sub', 'known_hosts')

    await trustKnownHostKey(khPath, '[10.1.2.3]:2200', 'ssh-ed25519', keyA.toString('base64'))

    const verified = await verifyKnownHostKey({
      hostname: '10.1.2.3',
      port: 2200,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(verified.status, 'match')
  })

  it('replaceKnownHostKey 清除标准、逗号多主机名与 hashed 旧条目并写入新指纹', async () => {
    const dir = await makeTempDir()
    const khPath = path.join(dir, 'known_hosts')

    const hashedTarget = makeHashedToken('192.168.1.100')
    await fs.writeFile(
      khPath,
      [
        '# keep comment',
        `192.168.1.100 ssh-ed25519 ${keyA.toString('base64')}`,
        `192.168.1.100,other.local ssh-ed25519 ${keyA.toString('base64')} my-comment`,
        `${hashedTarget} ssh-ed25519 ${keyA.toString('base64')}`,
        `unrelated.host ssh-ed25519 ${keyC.toString('base64')}`
      ].join('\n') + '\n',
      'utf8'
    )

    await replaceKnownHostKey(khPath, '192.168.1.100', 'ssh-ed25519', keyB.toString('base64'))

    // 新指纹匹配
    const matchNew = await verifyKnownHostKey({
      hostname: '192.168.1.100',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyB,
      knownHostsPath: khPath
    })
    assert.equal(matchNew.status, 'match')

    // 旧指纹不再匹配（说明标准与 hashed 旧条目均已清理）
    const oldMismatch = await verifyKnownHostKey({
      hostname: '192.168.1.100',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(oldMismatch.status, 'mismatch')

    // 同行另一主机 other.local 与无关主机 unrelated.host 均保留
    const otherMatch = await verifyKnownHostKey({
      hostname: 'other.local',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyA,
      knownHostsPath: khPath
    })
    assert.equal(otherMatch.status, 'match')

    const unrelatedMatch = await verifyKnownHostKey({
      hostname: 'unrelated.host',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyC,
      knownHostsPath: khPath
    })
    assert.equal(unrelatedMatch.status, 'match')

    const updatedContent = await fs.readFile(khPath, 'utf8')
    assert.ok(updatedContent.includes('# keep comment'))
    assert.ok(!updatedContent.includes(hashedTarget))
  })

  it('单连接 ignoreHostKeyMismatch: true 直接返回 ignored 且不污染 known_hosts', async () => {
    const dir = await makeTempDir()
    const khPath = path.join(dir, 'known_hosts')
    const originalContent = `192.168.50.10 ssh-ed25519 ${keyA.toString('base64')}\n`
    await fs.writeFile(khPath, originalContent, 'utf8')

    // 换机后公钥变为 keyB，开启 ignoreHostKeyMismatch
    const res = await verifyKnownHostKey({
      hostname: '192.168.50.10',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyB,
      knownHostsPath: khPath,
      ignoreHostKeyMismatch: true
    })

    assert.equal(res.status, 'ignored')
    assert.equal(res.fingerprint, computeSha256Fingerprint(keyB))
    // known_hosts 文件内容完全未被修改
    const afterContent = await fs.readFile(khPath, 'utf8')
    assert.equal(afterContent, originalContent)

    // 当文件不存在时同样不创建文件
    const missingPath = path.join(dir, 'should-not-exist-known_hosts')
    const resMissing = await verifyKnownHostKey({
      hostname: '192.168.50.11',
      port: 22,
      algorithm: 'ssh-ed25519',
      publicKey: keyB,
      knownHostsPath: missingPath,
      ignoreHostKeyMismatch: true
    })
    assert.equal(resMissing.status, 'ignored')
    await assert.rejects(() => fs.stat(missingPath), { code: 'ENOENT' })
  })
})
