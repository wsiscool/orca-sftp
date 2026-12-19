import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'
import type { HostAuthType, HostProfile } from '../shared/types.ts'
import { loadSshConfigHosts } from './ssh-config.ts'

const execFileAsync = promisify(execFile)

function getDefaultUsername(): string {
  try {
    const info = os.userInfo()
    if (info.username) return info.username
  } catch {
    // 忽略受限环境异常
  }
  return process.env.USER || process.env.USERNAME || 'root'
}

interface RawOrcaHost {
  id?: string
  name?: string
  alias?: string
  hostname?: string
  host?: string
  address?: string
  port?: number | string
  username?: string
  user?: string
  authType?: string
  identityFile?: string
  identity_file?: string
  proxyJump?: string
  proxy_jump?: string
  strictHostKeyChecking?: string
  userKnownHostsFile?: string
  hostKeyAlias?: string
  defaultRemotePath?: string
  default_remote_path?: string
}

function normalizeAuthType(raw: unknown, hasIdentityFile: boolean): HostAuthType {
  if (raw === 'agent' || raw === 'key' || raw === 'password') {
    return raw
  }
  return hasIdentityFile ? 'key' : 'agent'
}

function normalizeOrcaHost(raw: RawOrcaHost, defaultUser: string): HostProfile | null {
  const hostname = (raw.hostname || raw.host || raw.address || '').trim()
  const name = (raw.name || raw.alias || hostname || raw.id || '').trim()
  if (!hostname && !name) return null

  const effectiveHost = hostname || name
  const rawId = (raw.id || name || effectiveHost).trim()
  const id = rawId.startsWith('orca:') ? rawId : `orca:${rawId}`

  const parsedPort =
    typeof raw.port === 'number'
      ? raw.port
      : typeof raw.port === 'string'
        ? Number.parseInt(raw.port, 10)
        : 22
  const port =
    Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 22

  const username = (raw.username || raw.user || defaultUser).trim() || defaultUser
  const identityFile = (raw.identityFile || raw.identity_file || '').trim() || undefined
  const proxyJump = (raw.proxyJump || raw.proxy_jump || '').trim() || undefined
  const defaultRemotePath =
    (raw.defaultRemotePath || raw.default_remote_path || '').trim() || undefined

  return {
    id,
    name: name || effectiveHost,
    hostname: effectiveHost,
    port,
    username,
    source: 'orca',
    authType: normalizeAuthType(raw.authType, Boolean(identityFile)),
    ...(identityFile ? { identityFile } : {}),
    ...(proxyJump ? { proxyJump } : {}),
    ...(raw.strictHostKeyChecking ? { strictHostKeyChecking: raw.strictHostKeyChecking } : {}),
    ...(raw.userKnownHostsFile ? { userKnownHostsFile: raw.userKnownHostsFile } : {}),
    ...(raw.hostKeyAlias ? { hostKeyAlias: raw.hostKeyAlias } : {}),
    ...(defaultRemotePath ? { defaultRemotePath } : {})
  }
}

async function execOrcaHostList(): Promise<string> {
  try {
    const { stdout } = await execFileAsync('orca', ['host', 'list', '--json'], {
      timeout: 3000,
      windowsHide: true
    })
    return stdout
  } catch (err) {
    if (process.platform === 'win32' && (err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      const { stdout } = await execFileAsync('cmd.exe', ['/d', '/s', '/c', 'orca', 'host', 'list', '--json'], {
        timeout: 3000,
        windowsHide: true
      })
      return stdout
    }
    throw err
  }
}

/** 通过 `orca host list --json` 获取 Orca 托管的 SSH 主机；命令不可用或失败时静默返回空数组 */
async function discoverOrcaHosts(): Promise<HostProfile[]> {
  try {
    const stdout = await execOrcaHostList()
    if (!stdout || !stdout.trim()) return []

    const parsed: unknown = JSON.parse(stdout)
    const asObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    const resultObj = asObj?.result && typeof asObj.result === 'object' ? (asObj.result as Record<string, unknown>) : null
    const items: RawOrcaHost[] = Array.isArray(parsed)
      ? (parsed as RawOrcaHost[])
      : Array.isArray(asObj?.hosts)
        ? (asObj!.hosts as RawOrcaHost[])
        : Array.isArray(resultObj?.hosts)
          ? (resultObj!.hosts as RawOrcaHost[])
          : Array.isArray(asObj?.result)
            ? (asObj!.result as RawOrcaHost[])
            : []

    const defaultUser = getDefaultUsername()
    const result: HostProfile[] = []
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      if ((item as { kind?: unknown }).kind === 'local') continue
      const normalized = normalizeOrcaHost(item, defaultUser)
      if (normalized) {
        result.push(normalized)
      }
    }
    return result
  } catch {
    return []
  }
}

function normalizeManualHost(host: HostProfile): HostProfile {
  const id = host.id.startsWith('manual:') ? host.id : `manual:${host.id}`
  return {
    ...host,
    id,
    source: 'manual'
  }
}

/**
 * 合并发现三类主机：
 * 1. Orca SSH 主机（前缀 `orca:`）
 * 2. ~/.ssh/config 主机（前缀 `ssh:`）
 * 3. 手动保存主机（前缀 `manual:`）
 */
export async function discoverAllHosts(
  manualHosts: HostProfile[],
  homeDir?: string
): Promise<HostProfile[]> {
  const [orcaHosts, sshConfigHosts] = await Promise.all([
    discoverOrcaHosts(),
    loadSshConfigHosts(homeDir).catch(() => [] as HostProfile[])
  ])

  const merged: HostProfile[] = []
  const seenIds = new Set<string>()

  const pushUnique = (list: HostProfile[]) => {
    for (const host of list) {
      if (!seenIds.has(host.id)) {
        seenIds.add(host.id)
        merged.push(host)
      }
    }
  }

  pushUnique(orcaHosts)
  pushUnique(sshConfigHosts)
  pushUnique(manualHosts.map(normalizeManualHost))

  return merged
}
