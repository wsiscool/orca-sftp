import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import { applyLineEnding, detectLineEnding, looksBinary, parseOctalMode } from '../shared/file-utils.ts'
import { MSG } from '../shared/messages.ts'
import {
  assertSafeEntryName,
  posixBasename,
  posixDirname,
  posixJoin,
  posixNormalize,
  shellQuotePosix
} from '../shared/path-utils.ts'
import type { EditorFilePayload, FileEntry, HostKeyPrompt, HostProfile, LineEnding } from '../shared/types.ts'
import { verifyKnownHostKey } from './known-hosts.ts'
import { expandTilde } from './ssh-config.ts'

export interface ConnectionSecrets {
  password?: string
  passphrase?: string
}

export interface ConnectOptions {
  allHosts?: HostProfile[]
}

/** 主机指纹未信任或发生变更时抛出的受控错误（在发送任何凭据前中止） */
export class HostKeyVerificationError extends Error {
  readonly prompt: HostKeyPrompt

  constructor(prompt: HostKeyPrompt) {
    super(prompt.kind === 'mismatch' ? MSG.hostKey.mismatchTitle : MSG.hostKey.unknownTitle)
    this.name = 'HostKeyVerificationError'
    this.prompt = prompt
  }
}

/** 从 SSH wire-format 公钥缓冲区解析算法名称（RFC 4253） */
function parseKeyAlgorithm(keyBuffer: Buffer): string {
  if (keyBuffer.length >= 4) {
    const len = keyBuffer.readUInt32BE(0)
    if (len > 0 && len <= 128 && 4 + len <= keyBuffer.length) {
      const alg = keyBuffer.subarray(4, 4 + len).toString('ascii')
      if (/^[a-z0-9@._-]+$/i.test(alg)) {
        return alg
      }
    }
  }
  return 'unknown'
}

/** 获取平台默认 SSH Agent 套接字 */
function getDefaultAgentSocket(): string | undefined {
  if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK
  if (process.platform === 'win32') return '\\\\.\\pipe\\openssh-ssh-agent'
  return undefined
}

/** 读取默认常见私钥文件（当 authType 为 key 但未显式指定 identityFile 时兜底） */
async function readFirstAvailableDefaultKey(): Promise<Buffer | undefined> {
  const sshDir = path.join(os.homedir(), '.ssh')
  const candidates = ['id_ed25519', 'id_rsa', 'id_ecdsa']
  for (const name of candidates) {
    try {
      return await fs.readFile(path.join(sshDir, name))
    } catch {
      // 继续尝试下一个默认密钥
    }
  }
  return undefined
}

/** 解析单层 ProxyJump 规格为 HostProfile（优先复用 allHosts 中的已配置主机） */
function resolveProxyJumpHost(
  proxyJump: string,
  targetHost: HostProfile,
  allHosts?: HostProfile[]
): HostProfile {
  // 单层跳板：若用户配置了逗号分隔的多跳，取第一跳并提示（单层模式）
  const spec = proxyJump.split(',')[0].trim()

  if (allHosts && allHosts.length > 0) {
    const matched = allHosts.find(
      (h) => h.name === spec || h.id === spec || h.id === `ssh:${spec}` || h.id === `orca:${spec}`
    )
    if (matched) return matched
  }

  let username = targetHost.username
  let hostPortPart = spec
  const atIdx = spec.lastIndexOf('@')
  if (atIdx > 0) {
    username = spec.slice(0, atIdx)
    hostPortPart = spec.slice(atIdx + 1)
  }

  let hostname = hostPortPart
  let port = 22

  if (hostPortPart.startsWith('[')) {
    const endBracket = hostPortPart.indexOf(']')
    if (endBracket > 0) {
      hostname = hostPortPart.slice(1, endBracket)
      const rest = hostPortPart.slice(endBracket + 1)
      if (rest.startsWith(':')) {
        const parsed = Number.parseInt(rest.slice(1), 10)
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) port = parsed
      }
    }
  } else {
    const colonIdx = hostPortPart.lastIndexOf(':')
    if (colonIdx > 0) {
      const parsed = Number.parseInt(hostPortPart.slice(colonIdx + 1), 10)
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
        hostname = hostPortPart.slice(0, colonIdx)
        port = parsed
      }
    }
  }

  return {
    id: `jump:${spec}`,
    name: spec,
    hostname,
    port,
    username,
    source: 'ssh-config',
    authType: 'agent'
  }
}

/** 构建单个 ssh2 ConnectConfig 并附加 hostVerifier */
async function buildConnectConfig(
  host: HostProfile,
  secrets: ConnectionSecrets | undefined,
  onPrompt: (prompt: HostKeyPrompt) => void,
  sock?: ClientChannel
): Promise<ConnectConfig> {
  const config: ConnectConfig = {
    username: host.username,
    readyTimeout: 20_000,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 3,
    ...(sock ? { sock } : { host: host.hostname, port: host.port })
  }

  // 若显式提供了登录密码（含密码认证或弹窗临时输入密码），直接走 password + keyboard-interactive，
  // 避免先尝试 agent/默认私钥消耗服务器 MaxAuthTries 或阻塞认证流程
  if (host.authType === 'password' || (secrets?.password && host.authType !== 'key')) {
    if (secrets?.password !== undefined) {
      config.password = secrets.password
      config.tryKeyboard = true
    }
  } else if (host.authType === 'key') {
    if (host.identityFile) {
      const resolvedKeyPath = expandTilde(host.identityFile)
      try {
        config.privateKey = await fs.readFile(resolvedKeyPath)
      } catch (err) {
        const agentCheck = getDefaultAgentSocket()
        if (!agentCheck && secrets?.password === undefined) {
          throw err
        }
      }
    } else {
      const fallbackKey = await readFirstAvailableDefaultKey()
      if (fallbackKey) {
        config.privateKey = fallbackKey
      }
    }
    if (secrets?.passphrase) {
      config.passphrase = secrets.passphrase
    }
    const agent = getDefaultAgentSocket()
    if (agent) {
      config.agent = agent
    }
    if (secrets?.password !== undefined) {
      config.password = secrets.password
      config.tryKeyboard = true
    }
  } else {
    // agent 认证：附带默认 SSH Agent、显式或默认私钥（id_ed25519/id_rsa/id_ecdsa），以及已保存/临时密码
    const agent = getDefaultAgentSocket()
    if (agent) {
      config.agent = agent
    }
    if (host.identityFile) {
      try {
        config.privateKey = await fs.readFile(expandTilde(host.identityFile))
        if (secrets?.passphrase) {
          config.passphrase = secrets.passphrase
        }
      } catch {
        // 允许回退到默认私钥或 Agent
      }
    } else {
      const fallbackKey = await readFirstAvailableDefaultKey()
      if (fallbackKey) {
        config.privateKey = fallbackKey
        if (secrets?.passphrase) {
          config.passphrase = secrets.passphrase
        }
      }
    }
    if (secrets?.password !== undefined) {
      config.password = secrets.password
      config.tryKeyboard = true
    }
  }

  // 在发送任何用户凭据之前校验主机公钥指纹
  const hostVerifier = (key: Buffer | string, verify: (valid: boolean) => void) => {
    const keyBuffer = Buffer.isBuffer(key) ? key : Buffer.from(key, 'base64')
    const algorithm = parseKeyAlgorithm(keyBuffer)

    void verifyKnownHostKey({
      hostname: host.hostname,
      port: host.port,
      algorithm,
      publicKey: keyBuffer,
      knownHostsPath: host.userKnownHostsFile,
      hostKeyAlias: host.hostKeyAlias,
      ignoreHostKeyMismatch: host.ignoreHostKeyMismatch
    })
      .then((res) => {
        if (res.status === 'match' || res.status === 'ignored') {
          verify(true)
          return
        }
        onPrompt({
          kind: res.status,
          hostId: host.id,
          hostName: host.name,
          hostname: host.hostname,
          port: host.port,
          algorithm,
          fingerprint: res.fingerprint,
          previousFingerprint: res.previousFingerprint,
          publicKeyBase64: keyBuffer.toString('base64'),
          knownHostsPath: res.knownHostsPath,
          hostKeyTarget: res.hostKeyTarget
        })
        verify(false)
      })
      .catch(() => {
        verify(false)
      })
  }

  // @types/ssh2 的 hostVerifier 参数类型声明偏向 string，但未指定 hostHash 时运行时实际传入 Buffer
  ;(config as unknown as { hostVerifier: typeof hostVerifier }).hostVerifier = hostVerifier

  return config
}

/** 建立底层 SSH Client 连接（含 hostVerifier 拦截） */
async function connectSshClient(
  host: HostProfile,
  secrets: ConnectionSecrets | undefined,
  sock?: ClientChannel
): Promise<Client> {
  let pendingPrompt: HostKeyPrompt | null = null
  const config = await buildConnectConfig(
    host,
    secrets,
    (prompt) => {
      pendingPrompt = prompt
    },
    sock
  )

  return new Promise<Client>((resolve, reject) => {
    const client = new Client()
    let settled = false
    let serverAuthMethods: string[] | null = null

    const finishError = (err: Error) => {
      if (settled) return
      settled = true
      client.end()
      if (pendingPrompt) {
        reject(new HostKeyVerificationError(pendingPrompt))
      } else if (
        err.message.includes('All configured authentication methods failed') &&
        serverAuthMethods &&
        serverAuthMethods.length > 0
      ) {
        const supportsPassword =
          serverAuthMethods.includes('password') || serverAuthMethods.includes('keyboard-interactive')
        if (!supportsPassword) {
          reject(new Error(MSG.errors.authPasswordDisabled(serverAuthMethods, host.username)))
        } else {
          reject(new Error(MSG.errors.authPasswordRejected(host.username, serverAuthMethods)))
        }
      } else {
        reject(err)
      }
    }

    // 捕获服务器返回的 USERAUTH_FAILURE 允许认证方式列表（不记录任何密码内容）
    config.debug = (line: string) => {
      const m = line.match(/USERAUTH_FAILURE.*?\(methods:\s*([^)]+)\)/i)
      if (m && m[1]) {
        serverAuthMethods = m[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      }
    }

    client.once('ready', () => {
      if (settled) return
      settled = true
      resolve(client)
    })

    // 兼容禁用纯 password 而采用 keyboard-interactive (PAM) 的 SSH 服务端
    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
      const pw = secrets?.password ?? ''
      finish(prompts.map(() => pw))
    })

    // 必须使用持久的 on('error')，防止握手被拒后紧随的 TCP ECONNRESET 成为未捕获异常导致 Worker 崩溃
    client.on('error', (err) => {
      finishError(err)
    })

    client.once('close', () => {
      if (!settled) {
        finishError(new Error(MSG.errors.sshConnectionClosed(host.name)))
      }
    })

    client.connect(config)
  })
}

function isSftpNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: number | string }
  // SFTP STATUS_CODE.NO_SUCH_FILE === 2
  return e.code === 2 || e.code === 'ENOENT'
}

function isSymlinkMode(mode?: number): boolean {
  if (typeof mode !== 'number') return false
  return (mode & 0o170000) === 0o120000
}

function isDirectoryMode(mode?: number): boolean {
  if (typeof mode !== 'number') return false
  return (mode & 0o170000) === 0o040000
}

/** 单个已建立的 SFTP 连接封装 */
export class SftpConnection {
  readonly host: HostProfile
  private readonly client: Client
  private readonly sftp: SFTPWrapper
  private readonly jumpClient?: Client
  private alive = true
  private readonly activeTailStops = new Set<() => void>()
  private readonly closeListeners = new Set<() => void>()

  constructor(host: HostProfile, client: Client, sftp: SFTPWrapper, jumpClient?: Client) {
    this.host = host
    this.client = client
    this.sftp = sftp
    this.jumpClient = jumpClient

    const markClosed = () => {
      if (!this.alive) return
      this.alive = false
      for (const stop of this.activeTailStops) {
        try {
          stop()
        } catch {
          // 忽略关闭时的异常
        }
      }
      this.activeTailStops.clear()
      for (const listener of this.closeListeners) {
        try {
          listener()
        } catch {
          // 忽略回调异常
        }
      }
    }

    this.client.on('error', markClosed)
    this.sftp.on('error', markClosed)
    this.jumpClient?.on('error', markClosed)
    this.client.once('close', markClosed)
    this.client.once('end', markClosed)
    this.sftp.once('close', markClosed)
    this.sftp.once('end', markClosed)
    this.jumpClient?.once('close', markClosed)
    this.jumpClient?.once('end', markClosed)
  }

  get isAlive(): boolean {
    return this.alive
  }

  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  private assertAlive(): void {
    if (!this.alive) {
      throw new Error(MSG.errors.hostNotConnected)
    }
  }

  /** 为依赖 SFTP/SSH 回调的 Promise 绑定断线兜底，避免连接中断时回调永不触发导致 RPC 永久挂死 */
  private withAlivePromise<T>(executor: (resolve: (value: T) => void, reject: (reason?: unknown) => void) => void): Promise<T> {
    this.assertAlive()
    return new Promise<T>((resolve, reject) => {
      let settled = false
      const unsub = this.onClose(() => {
        if (!settled) {
          settled = true
          reject(new Error(MSG.errors.hostNotConnected))
        }
      })
      const safeResolve = (value: T) => {
        if (settled) return
        settled = true
        unsub()
        resolve(value)
      }
      const safeReject = (reason?: unknown) => {
        if (settled) return
        settled = true
        unsub()
        reject(reason)
      }
      try {
        executor(safeResolve, safeReject)
      } catch (err) {
        safeReject(err)
      }
    })
  }

  async getHomeDir(): Promise<string> {
    this.assertAlive()
    return new Promise<string>((resolve) => {
      this.sftp.realpath('.', (err, absPath) => {
        if (err || !absPath) {
          resolve('/')
          return
        }
        resolve(posixNormalize(absPath))
      })
    })
  }

  async listDir(dirPath: string): Promise<FileEntry[]> {
    this.assertAlive()
    const normDir = posixNormalize(dirPath)
    const rawList = await new Promise<
      Array<{ filename: string; attrs: { size: number; mtime: number; mode: number } }>
    >((resolve, reject) => {
      this.sftp.readdir(normDir, (err, list) => {
        if (err) {
          reject(err)
          return
        }
        resolve(list || [])
      })
    })

    const entries: FileEntry[] = []
    for (const item of rawList) {
      if (item.filename === '.' || item.filename === '..') continue
      const fullPath = posixJoin(normDir, item.filename)
      const mode = item.attrs.mode
      const isSymlink = isSymlinkMode(mode)
      let isDirectory = isDirectoryMode(mode)

      // 符号链接尝试 stat 判断目标是否为目录
      if (isSymlink) {
        const targetStat = await this.stat(fullPath).catch(() => null)
        if (targetStat) {
          isDirectory = targetStat.isDirectory
        }
      }

      entries.push({
        name: item.filename,
        path: fullPath,
        isDirectory,
        ...(isSymlink ? { isSymlink: true } : {}),
        size: item.attrs.size ?? 0,
        mtimeMs: (item.attrs.mtime ?? 0) * 1000,
        mode
      })
    }

    return entries
  }

  async stat(p: string): Promise<FileEntry | null> {
    this.assertAlive()
    const normPath = posixNormalize(p)
    return new Promise<FileEntry | null>((resolve, reject) => {
      this.sftp.stat(normPath, (err, stats) => {
        if (err) {
          if (isSftpNotFoundError(err)) {
            resolve(null)
            return
          }
          reject(err)
          return
        }
        resolve({
          name: posixBasename(normPath),
          path: normPath,
          isDirectory: stats.isDirectory(),
          isSymlink: stats.isSymbolicLink(),
          size: stats.size ?? 0,
          mtimeMs: (stats.mtime ?? 0) * 1000,
          mode: stats.mode
        })
      })
    })
  }

  private async lstat(p: string): Promise<FileEntry | null> {
    this.assertAlive()
    const normPath = posixNormalize(p)
    return new Promise<FileEntry | null>((resolve, reject) => {
      this.sftp.lstat(normPath, (err, stats) => {
        if (err) {
          if (isSftpNotFoundError(err)) {
            resolve(null)
            return
          }
          reject(err)
          return
        }
        resolve({
          name: posixBasename(normPath),
          path: normPath,
          isDirectory: stats.isDirectory(),
          isSymlink: stats.isSymbolicLink(),
          size: stats.size ?? 0,
          mtimeMs: (stats.mtime ?? 0) * 1000,
          mode: stats.mode
        })
      })
    })
  }

  async exists(p: string): Promise<boolean> {
    const info = await this.stat(p)
    return info !== null
  }

  async mkdir(parentPath: string, name: string): Promise<string> {
    this.assertAlive()
    const safeName = assertSafeEntryName(name)
    const target = posixJoin(parentPath, safeName)
    if (await this.exists(target)) {
      throw new Error(MSG.errors.alreadyExists(safeName))
    }
    await new Promise<void>((resolve, reject) => {
      this.sftp.mkdir(target, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
    return target
  }

  async createFile(parentPath: string, name: string): Promise<string> {
    this.assertAlive()
    const safeName = assertSafeEntryName(name)
    const target = posixJoin(parentPath, safeName)
    if (await this.exists(target)) {
      throw new Error(MSG.errors.alreadyExists(safeName))
    }
    const handle = await new Promise<Buffer>((resolve, reject) => {
      this.sftp.open(target, 'wx', (err, fd) => {
        if (err) reject(err)
        else resolve(fd)
      })
    })
    await new Promise<void>((resolve, reject) => {
      this.sftp.close(handle, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
    return target
  }

  async rename(oldPath: string, newName: string): Promise<string> {
    this.assertAlive()
    const safeName = assertSafeEntryName(newName)
    const normOld = posixNormalize(oldPath)
    const target = posixJoin(posixDirname(normOld), safeName)
    if (target === normOld) return target
    if (await this.exists(target)) {
      throw new Error(MSG.errors.alreadyExists(safeName))
    }
    await new Promise<void>((resolve, reject) => {
      this.sftp.rename(normOld, target, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
    return target
  }

  async renameRaw(oldPath: string, newPath: string): Promise<void> {
    this.assertAlive()
    const normOld = posixNormalize(oldPath)
    const normNew = posixNormalize(newPath)
    if (normOld === normNew) return

    // 优先使用 OpenSSH posix-rename 扩展以支持原子覆盖
    const tryPosixRename = (): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        if (typeof this.sftp.ext_openssh_rename !== 'function') {
          resolve(false)
          return
        }
        this.sftp.ext_openssh_rename(normOld, normNew, (err) => {
          resolve(!err)
        })
      })

    if (await tryPosixRename()) {
      return
    }

    this.assertAlive()
    await this.withAlivePromise<void>((resolve, reject) => {
      this.sftp.rename(normOld, normNew, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  async deleteFile(p: string): Promise<void> {
    const normPath = posixNormalize(p)
    await this.withAlivePromise<void>((resolve, reject) => {
      this.sftp.unlink(normPath, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  async deleteRecursive(p: string): Promise<void> {
    this.assertAlive()
    if (!p || !p.trim()) {
      throw new Error(MSG.errors.emptyRemoteDeletePath)
    }
    const normPath = posixNormalize(p)
    if (normPath === '/' || normPath === '.') {
      throw new Error(MSG.errors.deleteRemoteRootForbidden(normPath))
    }
    const info = await this.lstat(normPath)
    if (!info) return

    // 符号链接直接 unlink，不跟随进入目标目录
    if (info.isSymlink || !info.isDirectory) {
      await this.deleteFile(normPath)
      return
    }

    const children = await this.listDir(normPath)
    for (const child of children) {
      if (child.isSymlink || !child.isDirectory) {
        await this.deleteFile(child.path)
      } else {
        await this.deleteRecursive(child.path)
      }
    }

    await this.withAlivePromise<void>((resolve, reject) => {
      this.sftp.rmdir(normPath, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  async chmod(p: string, modeStr: string): Promise<void> {
    this.assertAlive()
    const mode = parseOctalMode(modeStr)
    const normPath = posixNormalize(p)
    await new Promise<void>((resolve, reject) => {
      this.sftp.chmod(normPath, mode, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  async readText(p: string, maxKB: number): Promise<EditorFilePayload> {
    this.assertAlive()
    const normPath = posixNormalize(p)
    const maxBytes = maxKB * 1024
    const info = await this.stat(normPath)
    if (!info) {
      throw new Error(MSG.errors.fileNotFound(normPath))
    }
    if (info.size > maxBytes) {
      throw new Error(MSG.editor.tooLarge(Math.ceil(info.size / 1024), maxKB))
    }

    const chunks: Buffer[] = []
    let total = 0

    await this.withAlivePromise<void>((resolve, reject) => {
      let ended = false
      const stream = this.sftp.createReadStream(normPath)
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > maxBytes) {
          stream.destroy(new Error(MSG.editor.tooLarge(Math.ceil(total / 1024), maxKB)))
          return
        }
        chunks.push(chunk)
      })
      stream.on('error', reject)
      stream.once('end', () => {
        ended = true
        resolve()
      })
      stream.once('close', () => {
        if (!ended) reject(new Error(MSG.errors.remoteReadInterrupted))
      })
    })

    const buffer = Buffer.concat(chunks, total)
    if (looksBinary(buffer)) {
      throw new Error(MSG.editor.binaryRejected)
    }

    const content = buffer.toString('utf8')
    const lineEnding = detectLineEnding(content)
    const contentHash = crypto.createHash('sha256').update(buffer).digest('hex')

    return {
      side: 'remote',
      hostId: this.host.id,
      path: normPath,
      name: posixBasename(normPath),
      content,
      size: buffer.length,
      lineEnding,
      contentHash
    }
  }

  async writeText(
    p: string,
    content: string,
    lineEnding: LineEnding,
    options?: { expectedHash?: string; force?: boolean; recreate?: boolean; maxCheckKB?: number }
  ): Promise<{ size: number; contentHash: string }> {
    this.assertAlive()
    const inputPath = posixNormalize(p)

    // R6-01 & R7-01 符号链接保护：检测目标文件类型时仅允许 ENOENT（新建文件）返回 null，
    // 其他 lstat 异常一律中止保存，防止异常被吞后绕过软链接保护
    let normPath = inputPath
    let linkInfo: FileEntry | null = null
    try {
      linkInfo = await this.lstat(inputPath)
    } catch (err) {
      if (!isSftpNotFoundError(err)) {
        throw new Error(
          MSG.errors.remoteStatTypeFailed(inputPath, err instanceof Error ? err.message : String(err))
        )
      }
    }
    if (linkInfo?.isSymlink) {
      const resolved = await this.withAlivePromise<string | null>((resolve) => {
        if (typeof this.sftp.realpath !== 'function') {
          resolve(null)
          return
        }
        this.sftp.realpath(inputPath, (err, absPath) => {
          resolve(err || !absPath ? null : posixNormalize(absPath))
        })
      }).catch(() => null)
      if (!resolved) {
        throw new Error(MSG.errors.remoteSymlinkResolveFailed(inputPath))
      }
      normPath = resolved
    }

    const existingRaw = await this.withAlivePromise<{ size: number; mode?: number; uid?: number; gid?: number } | null>(
      (resolve, reject) => {
        this.sftp.stat(normPath, (err, stats) => {
          if (err) {
            if (isSftpNotFoundError(err)) {
              resolve(null)
              return
            }
            reject(err)
            return
          }
          resolve({
            size: stats.size ?? 0,
            mode: stats.mode,
            uid: stats.uid,
            gid: stats.gid
          })
        })
      }
    )

    const isRecreate = Boolean(options?.recreate && !options?.force)

    const verifyRemoteTargetVersion = async (
      targetStat: { size: number } | null,
      stage: 'editing' | 'saving'
    ): Promise<void> => {
      if (isRecreate) {
        // R10-01：重新创建模式要求目标文件不存在；若已被其他程序恢复/新建，禁止覆盖
        if (targetStat) {
          throw new Error(MSG.errors.editorConflictRecreated(true))
        }
        return
      }
      if (!options?.expectedHash || options.force) return
      // R8-01：若打开编辑时文件存在，而当前目标已被删除或移动，绝不静默重建，提示用户确认
      if (!targetStat) {
        throw new Error(MSG.errors.editorConflictDeleted(true, stage))
      }
      const maxCheckBytes = (options.maxCheckKB ?? 4096) * 1024
      // R3-02：文件超过可校验上限时绝不静默放行，明确触发冲突提示由用户决定
      if (targetStat.size > maxCheckBytes) {
        throw new Error(MSG.errors.editorConflictTooLarge(true))
      }
      const chunks: Buffer[] = []
      await this.withAlivePromise<void>((resolve, reject) => {
        let ended = false
        const rs = this.sftp.createReadStream(normPath)
        rs.on('data', (c: Buffer) => chunks.push(c))
        rs.on('error', (err: Error) => {
          if (isSftpNotFoundError(err)) {
            reject(new Error(MSG.errors.editorConflictDeleted(true, stage)))
            return
          }
          reject(err)
        })
        rs.once('end', () => {
          ended = true
          resolve()
        })
        rs.once('close', () => {
          if (!ended) reject(new Error(MSG.errors.remoteVerifyInterrupted))
        })
      })
      const currentHash = crypto.createHash('sha256').update(Buffer.concat(chunks)).digest('hex')
      if (currentHash !== options.expectedHash) {
        throw new Error(MSG.errors.editorConflictModified(true, stage))
      }
    }

    await verifyRemoteTargetVersion(existingRaw, 'editing')

    const formatted = applyLineEnding(content, lineEnding)
    const buffer = Buffer.from(formatted, 'utf8')
    const contentHash = crypto.createHash('sha256').update(buffer).digest('hex')
    const dir = posixDirname(normPath)
    const base = posixBasename(normPath)
    const tmpPath = posixJoin(dir, `.${base}.orca-edit.${crypto.randomBytes(4).toString('hex')}.tmp`)

    // R3-03 & R5 & R6 & R7：以 { flags: 'wx', mode: 0o600 } 创建临时文件，提交前校验实际写入完整性，
    // 按 POSIX 顺序先恢复属主（失败时校验实际 uid/gid），再恢复权限，最后安全替换。
    let tmpOwned = false
    try {
      await this.withAlivePromise<void>((resolve, reject) => {
        let finished = false
        let hadError = false
        const stream = this.sftp.createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 })
        stream.once('open', () => {
          tmpOwned = true
        })
        stream.on('error', (err: Error) => {
          hadError = true
          reject(err)
        })
        stream.once('finish', () => {
          finished = true
          tmpOwned = true
        })
        stream.once('close', () => {
          if (finished || (!hadError && this.alive)) {
            tmpOwned = true
            resolve()
          } else {
            reject(new Error(MSG.errors.remoteWriteTempInterrupted))
          }
        })
        stream.end(buffer)
      })

      // R7-02：提交前校验临时文件实际写入大小与 SHA-256，防止写入流提前关闭导致配置文件被截断
      const writtenStat = await this.withAlivePromise<{ size: number; uid?: number; gid?: number }>((resolve, reject) => {
        this.sftp.stat(tmpPath, (err, stats) => {
          if (err || !stats) {
            reject(new Error(MSG.errors.remoteVerifyTempStatFailed(err?.message ?? 'empty stat')))
            return
          }
          resolve({ size: stats.size ?? 0, uid: stats.uid, gid: stats.gid })
        })
      })
      if (writtenStat.size !== buffer.length) {
        throw new Error(MSG.errors.remoteTempIncomplete(buffer.length, writtenStat.size))
      }
      if (buffer.length > 0) {
        const actualHash = await this.withAlivePromise<string>((resolve, reject) => {
          let ended = false
          const hash = crypto.createHash('sha256')
          const rs = this.sftp.createReadStream(tmpPath)
          rs.on('data', (chunk: Buffer) => hash.update(chunk))
          rs.on('error', (err: Error) => reject(new Error(MSG.errors.remoteVerifyTempReadFailed(err.message))))
          rs.once('end', () => {
            ended = true
            resolve(hash.digest('hex'))
          })
          rs.once('close', () => {
            if (!ended) reject(new Error(MSG.errors.remoteVerifyTempReadClosed))
          })
        })
        if (actualHash !== contentHash) {
          throw new Error(MSG.errors.remoteTempHashMismatch)
        }
      }

      // R6-06 & R6-02：先尝试恢复原文件所有者/所属组；失败时核对实际 uid/gid，避免静默改变文件归属
      if (
        existingRaw?.uid !== undefined &&
        existingRaw?.gid !== undefined &&
        typeof this.sftp.chown === 'function'
      ) {
        const chownErr = await this.withAlivePromise<Error | null>((resolve) => {
          this.sftp.chown(tmpPath, existingRaw.uid!, existingRaw.gid!, (err) => {
            resolve(err ?? null)
          })
        })
        if (chownErr) {
          const tmpStat = await this.withAlivePromise<{ uid?: number; gid?: number } | null>((resolve) => {
            this.sftp.stat(tmpPath, (err, stats) => {
              if (err || !stats) {
                resolve(null)
                return
              }
              resolve({ uid: stats.uid, gid: stats.gid })
            })
          }).catch(() => null)

          const ownerAlreadyMatches =
            tmpStat !== null && tmpStat.uid === existingRaw.uid && tmpStat.gid === existingRaw.gid
          if (!ownerAlreadyMatches) {
            throw new Error(
              MSG.errors.remoteChownFailed(
                existingRaw.uid,
                existingRaw.gid,
                tmpStat?.uid !== undefined ? String(tmpStat.uid) : MSG.common.unknown,
                tmpStat?.gid !== undefined ? String(tmpStat.gid) : MSG.common.unknown,
                chownErr.message
              )
            )
          }
        }
      }

      // R4-03 & R6-06：在 chown 之后严格恢复权限（避免 chown 清除 SUID/SGID 位），失败则中止提交
      if (existingRaw?.mode !== undefined) {
        await this.withAlivePromise<void>((resolve, reject) => {
          this.sftp.chmod(tmpPath, existingRaw.mode! & 0o7777, (err) => {
            if (err) reject(new Error(MSG.errors.remoteChmodFailed(err.message)))
            else resolve()
          })
        })
      }

      // R8-02 & R10-01：临时文件提交前再次检查原文件状态（正常模式防并发修改/删除，recreate 模式防覆盖刚恢复文件）
      if (isRecreate || (options?.expectedHash && !options.force)) {
        const preCommitStat = await this.withAlivePromise<{ size: number } | null>((resolve, reject) => {
          this.sftp.stat(normPath, (err, stats) => {
            if (err) {
              if (isSftpNotFoundError(err)) {
                resolve(null)
                return
              }
              reject(err)
              return
            }
            resolve({ size: stats.size ?? 0 })
          })
        })
        await verifyRemoteTargetVersion(preCommitStat, 'saving')
      }

      if (!existingRaw) {
        await this.renameRaw(tmpPath, normPath)
        tmpOwned = false
      } else {
        try {
          await this.renameRaw(tmpPath, normPath)
          tmpOwned = false
        } catch {
          const prevPath = posixJoin(dir, `.${base}.orca-prev.${crypto.randomBytes(4).toString('hex')}.bak`)
          await this.renameRaw(normPath, prevPath)
          try {
            await this.renameRaw(tmpPath, normPath)
            tmpOwned = false
          } catch (commitErr) {
            const commitMsg = (commitErr as Error)?.message ?? String(commitErr)
            try {
              await this.renameRaw(prevPath, normPath)
            } catch {
              throw new Error(MSG.errors.remoteSaveCommitRollbackFailed(prevPath, commitMsg))
            }
            throw new Error(MSG.errors.remoteSaveCommitRestored(commitMsg))
          }
          await this.deleteFile(prevPath).catch(() => undefined)
        }
      }
    } catch (err) {
      if (tmpOwned) {
        await this.deleteFile(tmpPath).catch(() => undefined)
      }
      throw err
    }

    return { size: buffer.length, contentHash }
  }

  createReadStream(p: string, options?: { start?: number }): Readable {
    this.assertAlive()
    const normPath = posixNormalize(p)
    return this.sftp.createReadStream(normPath, {
      ...(options?.start !== undefined ? { start: options.start } : {}),
      highWaterMark: 64 * 1024
    })
  }

  createWriteStream(p: string, options?: { flags?: string; start?: number }): Writable {
    this.assertAlive()
    const normPath = posixNormalize(p)
    return this.sftp.createWriteStream(normPath, {
      flags: (options?.flags ?? 'w') as 'w' | 'a' | 'r+',
      ...(options?.start !== undefined ? { start: options.start } : {}),
      highWaterMark: 64 * 1024
    })
  }

  async startTail(
    p: string,
    onLines: (lines: string[]) => void,
    onEnd: (reason?: string) => void
  ): Promise<{ initialLines: string[]; stop: () => void }> {
    this.assertAlive()
    const normPath = posixNormalize(p)
    const cmd = `tail -n 200 -f -- ${shellQuotePosix(normPath)}`

    return this.withAlivePromise<{ initialLines: string[]; stop: () => void }>((resolve, reject) => {
      this.client.exec(cmd, (err, channel) => {
        if (err) {
          reject(err)
          return
        }

        let stopped = false
        let ended = false
        let collectingInitial = true
        let remainder = ''
        const initialLines: string[] = []
        let stderrBuf = ''
        const stdoutDecoder = new StringDecoder('utf8')
        const stderrDecoder = new StringDecoder('utf8')
        let initTimer: ReturnType<typeof setTimeout> | null = null

        const emitEnd = (reason?: string) => {
          if (ended) return
          ended = true
          this.activeTailStops.delete(stop)
          if (collectingInitial) {
            collectingInitial = false
            if (initTimer) {
              clearTimeout(initTimer)
              initTimer = null
            }
            reject(new Error(reason || MSG.errors.remoteTailEarlyExit))
            return
          }
          if (!stopped) {
            onEnd(reason)
          }
        }

        const stop = () => {
          if (stopped) return
          stopped = true
          if (initTimer) {
            clearTimeout(initTimer)
            initTimer = null
          }
          this.activeTailStops.delete(stop)
          try {
            channel.signal?.('INT')
          } catch {
            // 部分服务器不支持 signal
          }
          try {
            channel.write('\x03')
          } catch {
            // 忽略已关闭写入异常
          }
          try {
            channel.close()
          } catch {
            // 忽略关闭异常
          }
          try {
            channel.destroy()
          } catch {
            // 忽略销毁异常
          }
        }

        this.activeTailStops.add(stop)

        const handleData = (chunk: Buffer) => {
          if (stopped) return
          const text = remainder + stdoutDecoder.write(chunk)
          const parts = text.split(/\r?\n/)
          remainder = parts.pop() ?? ''
          if (parts.length === 0) return

          if (collectingInitial) {
            initialLines.push(...parts)
          } else {
            onLines(parts)
          }
        }

        channel.on('data', handleData)
        channel.stderr.on('data', (chunk: Buffer) => {
          stderrBuf += stderrDecoder.write(chunk)
        })

        channel.once('close', (code?: number) => {
          const tailLeft = remainder + stdoutDecoder.end()
          if (tailLeft && !stopped) {
            if (collectingInitial) {
              initialLines.push(tailLeft)
            } else {
              onLines([tailLeft])
            }
            remainder = ''
          }
          stderrBuf += stderrDecoder.end()
          const reason = stderrBuf.trim() || (code ? MSG.errors.remoteTailExitCode(code) : undefined)
          emitEnd(reason)
        })

        channel.on('error', (channelErr: Error) => {
          emitEnd(channelErr.message)
        })

        // 短暂收集首批输出（120ms），避免空文件阻塞同时让初始行随返回值一起下发
        initTimer = setTimeout(() => {
          initTimer = null
          if (ended) return
          collectingInitial = false
          resolve({ initialLines, stop })
        }, 120)
      })
    })
  }

  close(): void {
    this.alive = false
    for (const stop of this.activeTailStops) {
      try {
        stop()
      } catch {
        // 忽略
      }
    }
    this.activeTailStops.clear()

    try {
      this.sftp.end()
    } catch {
      // 忽略
    }
    try {
      this.client.end()
    } catch {
      // 忽略
    }
    if (this.jumpClient) {
      try {
        this.jumpClient.end()
      } catch {
        // 忽略
      }
    }
  }
}

/** 建立单个 SFTP 连接（支持单层 ProxyJump 与 hostVerifier 校验） */
export async function connectSftp(
  host: HostProfile,
  secrets?: ConnectionSecrets,
  options?: ConnectOptions
): Promise<SftpConnection> {
  let jumpClient: Client | undefined
  let tunnelStream: ClientChannel | undefined

  try {
    if (host.proxyJump && host.proxyJump.trim()) {
      const jumpHost = resolveProxyJumpHost(host.proxyJump, host, options?.allHosts)
      jumpClient = await connectSshClient(jumpHost, undefined)
      tunnelStream = await new Promise<ClientChannel>((resolve, reject) => {
        let settled = false
        const fail = (err: Error) => {
          if (settled) return
          settled = true
          reject(err)
        }
        jumpClient!.once('close', () => fail(new Error(MSG.errors.jumpHostClosed(jumpHost.name))))
        jumpClient!.forwardOut('127.0.0.1', 0, host.hostname, host.port, (err, stream) => {
          if (err) {
            fail(new Error(MSG.errors.jumpHostForwardFailed(jumpHost.name, err.message)))
            return
          }
          stream.on('error', () => {
            // 持久错误监听，防止隧道流次生错误导致 Worker 崩溃
          })
          if (!settled) {
            settled = true
            resolve(stream)
          }
        })
      })
    }

    const client = await connectSshClient(host, secrets, tunnelStream)
    const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      let settled = false
      const fail = (err: Error) => {
        if (settled) return
        settled = true
        client.end()
        reject(err)
      }
      client.once('close', () => fail(new Error(MSG.errors.sftpInitClosed)))
      client.sftp((err, wrapper) => {
        if (err) {
          fail(err)
          return
        }
        if (!settled) {
          settled = true
          resolve(wrapper)
        }
      })
    })

    return new SftpConnection(host, client, sftp, jumpClient)
  } catch (err) {
    if (jumpClient) {
      try {
        jumpClient.end()
      } catch {
        // 忽略
      }
    }
    throw err
  }
}

/** SFTP 连接池：按 hostId 管理多主机连接生命周期 */
export class SftpClientPool {
  private readonly connections = new Map<string, SftpConnection>()
  private readonly pending = new Map<string, Promise<SftpConnection>>()

  get(hostId: string): SftpConnection | undefined {
    const conn = this.connections.get(hostId)
    if (!conn) return undefined
    if (!conn.isAlive) {
      this.connections.delete(hostId)
      return undefined
    }
    return conn
  }

  has(hostId: string): boolean {
    return this.get(hostId) !== undefined
  }

  async connect(
    host: HostProfile,
    secrets?: ConnectionSecrets,
    options?: ConnectOptions
  ): Promise<SftpConnection> {
    const existing = this.connections.get(host.id)
    if (existing) {
      if (existing.isAlive) {
        return existing
      }
      this.connections.delete(host.id)
    }

    const inFlight = this.pending.get(host.id)
    if (inFlight) {
      return inFlight
    }

    const promise = connectSftp(host, secrets, options)
      .then((conn) => {
        const prev = this.connections.get(host.id)
        if (prev && prev !== conn) {
          prev.close()
        }
        this.connections.set(host.id, conn)
        conn.onClose(() => {
          if (this.connections.get(host.id) === conn) {
            this.connections.delete(host.id)
          }
        })
        return conn
      })
      .finally(() => {
        if (this.pending.get(host.id) === promise) {
          this.pending.delete(host.id)
        }
      })

    this.pending.set(host.id, promise)
    return promise
  }

  disconnect(hostId: string): void {
    const conn = this.connections.get(hostId)
    if (conn) {
      this.connections.delete(hostId)
      conn.close()
    }
  }

  disconnectAll(): void {
    for (const conn of this.connections.values()) {
      conn.close()
    }
    this.connections.clear()
  }

  getConnectedHostIds(): string[] {
    const aliveIds: string[] = []
    for (const [id, conn] of this.connections.entries()) {
      if (conn.isAlive) {
        aliveIds.push(id)
      } else {
        this.connections.delete(id)
      }
    }
    return aliveIds
  }
}
