import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { expandTilde, loadSshConfigHosts, parseSshConfigContent } from '../src/worker/ssh-config.ts'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-sftp-ssh-config-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('ssh-config', () => {
  it('expandTilde 正确展开 ~ 路径', () => {
    const fakeHome = path.join(os.tmpdir(), 'fake-home')
    assert.equal(expandTilde('~', fakeHome), fakeHome)
    assert.equal(expandTilde('~/.ssh/id_ed25519', fakeHome), path.join(fakeHome, '.ssh/id_ed25519'))
    assert.equal(expandTilde('/etc/ssh/config', fakeHome), '/etc/ssh/config')
  })

  it('parseSshConfigContent 解析多段 Host、通配符过滤及 first-match-wins 继承', () => {
    const content = `
# 全局与多段配置
Host prod-web prod-api
  User deploy
  Port 2222
  IdentityFile "~/.ssh/id_prod"
  ProxyJump bastion.internal

Host prod-web
  HostName 10.0.1.10
  Port 2200
  HostKeyAlias prod-web-alias

Host prod-api
  HostName=10.0.1.20
  ProxyJump none

Host *.prod
  User wildcard-user

Host prod-* !prod-api
  StrictHostKeyChecking no

Host *
  User fallback-user
  Port 22
  UserKnownHostsFile ~/.ssh/custom_known_hosts
`

    const hosts = parseSshConfigContent(content)
    // 仅包含具名主机，过滤掉 *.prod / prod-* / !prod-api / *
    assert.deepEqual(
      hosts.map((h) => h.name),
      ['prod-web', 'prod-api']
    )

    const web = hosts[0]
    assert.equal(web.id, 'ssh:prod-web')
    assert.equal(web.hostname, '10.0.1.10')
    // first-match-wins：首段 prod-web prod-api 的 Port 2222 优先于后段 2200
    assert.equal(web.port, 2222)
    assert.equal(web.username, 'deploy')
    assert.equal(web.authType, 'key')
    assert.equal(web.identityFile, '~/.ssh/id_prod')
    assert.equal(web.proxyJump, 'bastion.internal')
    assert.equal(web.hostKeyAlias, 'prod-web-alias')
    assert.equal(web.strictHostKeyChecking, 'no')
    assert.equal(web.userKnownHostsFile, '~/.ssh/custom_known_hosts')
    assert.equal(web.source, 'ssh-config')

    const api = hosts[1]
    assert.equal(api.id, 'ssh:prod-api')
    assert.equal(api.hostname, '10.0.1.20')
    assert.equal(api.port, 2222)
    assert.equal(api.username, 'deploy')
    assert.equal(api.identityFile, '~/.ssh/id_prod')
    // 首段已有 ProxyJump bastion.internal，first-match-wins 生效
    assert.equal(api.proxyJump, 'bastion.internal')
    // 被 !prod-api 排除，不继承 StrictHostKeyChecking
    assert.equal(api.strictHostKeyChecking, undefined)
    assert.equal(api.userKnownHostsFile, '~/.ssh/custom_known_hosts')
  })

  it('parseSshConfigContent 处理 ProxyJump none、无 IdentityFile 及非法端口', () => {
    const content = `
Host lab-box
  HostName 192.168.10.5
  Port 99999
  User ops
  ProxyJump none
`
    const hosts = parseSshConfigContent(content)
    assert.equal(hosts.length, 1)
    assert.equal(hosts[0].port, 22)
    assert.equal(hosts[0].authType, 'agent')
    assert.equal(hosts[0].identityFile, undefined)
    assert.equal(hosts[0].proxyJump, undefined)
  })

  it('loadSshConfigHosts 支持相对路径 Include、通配符 Include 与防循环引用', async () => {
    const fakeHome = await makeTempDir()
    const sshDir = path.join(fakeHome, '.ssh')
    const confDir = path.join(sshDir, 'conf.d')
    await fs.mkdir(confDir, { recursive: true })

    await fs.writeFile(
      path.join(sshDir, 'config'),
      [
        'Include conf.d/*.conf',
        'Include extra.conf',
        '',
        'Host main-host',
        '  HostName 10.10.0.1',
        '  User root',
        '',
        'Host *',
        '  Port 2202'
      ].join('\n'),
      'utf8'
    )

    await fs.writeFile(
      path.join(confDir, '01-plc.conf'),
      [
        'Host plc-line1',
        '  HostName 192.168.100.11',
        '  User plc',
        '  IdentityFile ~/.ssh/plc_key',
        '  HostKeyAlias plc-1'
      ].join('\n'),
      'utf8'
    )

    // 循环引用回主 config，应安全忽略不死循环
    await fs.writeFile(
      path.join(sshDir, 'extra.conf'),
      [
        'Include config',
        'Host jump-node',
        '  HostName 172.16.0.2',
        '  ProxyJump main-host'
      ].join('\n'),
      'utf8'
    )

    const hosts = await loadSshConfigHosts(fakeHome)
    assert.deepEqual(
      hosts.map((h) => h.name),
      ['plc-line1', 'jump-node', 'main-host']
    )

    const plc = hosts.find((h) => h.name === 'plc-line1')!
    assert.equal(plc.hostname, '192.168.100.11')
    assert.equal(plc.port, 2202)
    assert.equal(plc.username, 'plc')
    assert.equal(plc.identityFile, '~/.ssh/plc_key')
    assert.equal(plc.hostKeyAlias, 'plc-1')

    const jump = hosts.find((h) => h.name === 'jump-node')!
    assert.equal(jump.proxyJump, 'main-host')
    assert.equal(jump.port, 2202)
  })

  it('loadSshConfigHosts 在 config 不存在时返回空数组', async () => {
    const fakeHome = await makeTempDir()
    const hosts = await loadSshConfigHosts(fakeHome)
    assert.deepEqual(hosts, [])
  })
})
