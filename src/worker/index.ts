import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Disposable, OrcaWorkerApi, OrcaWorkspaceListItem } from 'orca/worker'
import '../protocol.ts'
import { formatBytes } from '../shared/file-utils.ts'
import { MSG, normalizeLanguageSetting, resolveLocale, setCurrentLocale } from '../shared/messages.ts'
import { posixBasename, posixDirname, posixNormalize } from '../shared/path-utils.ts'
import {
  DEFAULT_PLUGIN_SETTINGS,
  type BookmarkEntry,
  type HostProfile,
  type HostStatusSnapshot,
  type PersistedSessionState,
  type PluginUserSettings,
  type SaveHostInput,
  type TransferSnapshot,
  type WorkspaceHint
} from '../shared/types.ts'
import { discoverAllHosts } from './host-discovery.ts'
import { replaceKnownHostKey, trustKnownHostKey } from './known-hosts.ts'
import {
  createFileLocal,
  deleteLocal,
  getLocalHome,
  listLocalDir,
  mkdirLocal,
  readLocalText,
  renameLocal,
  startLocalTail,
  writeLocalText
} from './local-fs.ts'
import {
  HostKeyVerificationError,
  SftpClientPool,
  type ConnectionSecrets,
  type SftpConnection
} from './sftp-client.ts'
import { TailSessions } from './tail-sessions.ts'
import { TransferManager, type RemoteTransferAdapter } from './transfer-manager.ts'

const STORAGE_MANUAL_HOSTS = 'sftp.manualHosts.v1'
const STORAGE_BOOKMARKS = 'sftp.bookmarks.v1'
const STORAGE_SESSION = 'sftp.session.v1'
const SECRET_PREFIX = 'host-secret:'

const DEFAULT_SETTINGS: PluginUserSettings = DEFAULT_PLUGIN_SETTINGS

const DEFAULT_SESSION: PersistedSessionState = {
  lastHostId: null,
  lastLocalPath: null,
  remotePathsByHost: {},
  activeTab: 'local'
}

let activePool: SftpClientPool | null = null
let activeTransferManager: TransferManager | null = null
let activeTailSessions: TailSessions | null = null
let activeDisposers: Disposable[] = []

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? Math.round(val) : Number.parseInt(String(val ?? ''), 10)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function normalizeSettings(raw: Record<string, unknown> | undefined): PluginUserSettings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  return {
    language: normalizeLanguageSetting(raw.language),
    defaultLayout: raw.defaultLayout === 'tabs' ? 'tabs' : 'split',
    maxConcurrentTransfers: clampInt(raw.maxConcurrentTransfers, DEFAULT_SETTINGS.maxConcurrentTransfers, 1, 6),
    showHiddenFiles: typeof raw.showHiddenFiles === 'boolean' ? raw.showHiddenFiles : DEFAULT_SETTINGS.showHiddenFiles,
    notifyOnQueueComplete:
      typeof raw.notifyOnQueueComplete === 'boolean'
        ? raw.notifyOnQueueComplete
        : DEFAULT_SETTINGS.notifyOnQueueComplete,
    maxEditableFileKB: clampInt(raw.maxEditableFileKB, DEFAULT_SETTINGS.maxEditableFileKB, 64, 4096)
  }
}

function isMissingRemoteError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  if (code === 2 || code === 'ENOENT') return true
  const msg = err instanceof Error ? err.message.toLowerCase() : ''
  return msg.includes('no such file') || msg.includes('not found') || msg.includes('enoent')
}

function toWorkspaceHint(ws: OrcaWorkspaceListItem | null | undefined, hosts: HostProfile[]): WorkspaceHint | null {
  if (!ws) return null
  const wsPath = (ws.path || '').trim()
  if (!wsPath) return null
  const isRemote = Boolean(ws.hostId && ws.hostId !== 'local')
  let matchedHostId: string | undefined
  if (isRemote && ws.hostId) {
    const matched = hosts.find(
      (h) => h.id === ws.hostId || h.id === `orca:${ws.hostId}` || h.name === ws.hostId
    )
    matchedHostId = matched?.id ?? ws.hostId
  }
  return {
    name: ws.name,
    path: wsPath,
    hostId: matchedHostId,
    isRemote
  }
}

function toTransferAdapter(conn: SftpConnection): RemoteTransferAdapter {
  async function ensureRemoteDirRecursive(dirPath: string): Promise<void> {
    const norm = posixNormalize(dirPath)
    if (norm === '/' || norm === '.') return
    if (await conn.exists(norm)) return
    const parent = posixDirname(norm)
    if (parent !== norm) {
      await ensureRemoteDirRecursive(parent)
    }
    const name = posixBasename(norm)
    if (name && name !== '/') {
      try {
        await conn.mkdir(parent, name)
      } catch (err) {
        if (!(await conn.exists(norm))) throw err
      }
    }
  }

  return {
    listDir: (remotePath) => conn.listDir(remotePath),
    stat: async (remotePath) => {
      const info = await conn.stat(remotePath)
      if (!info) {
        const err = new Error(MSG.errors.remotePathMissing(remotePath)) as NodeJS.ErrnoException
        err.code = 'ENOENT'
        throw err
      }
      return info
    },
    exists: (remotePath) => conn.exists(remotePath),
    mkdir: (remotePath) => ensureRemoteDirRecursive(remotePath),
    renameRaw: (oldPath, newPath) => conn.renameRaw(oldPath, newPath),
    deleteFile: (remotePath) => conn.deleteFile(remotePath),
    createReadStream: (remotePath, options) => conn.createReadStream(remotePath, options),
    createWriteStream: (remotePath, options) => conn.createWriteStream(remotePath, options)
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  const pool = new SftpClientPool()
  const tailSessions = new TailSessions()
  activePool = pool
  activeTailSessions = tailSessions
  activeDisposers = []

  let currentSettings: PluginUserSettings = { ...DEFAULT_SETTINGS }
  let lastHostLocale: string | undefined
  let cachedHosts: HostProfile[] = []
  const hostStates = new Map<string, HostStatusSnapshot>()

  function syncLocale(hostLocale?: string): 'zh-CN' | 'en' {
    if (hostLocale && hostLocale.trim()) {
      lastHostLocale = hostLocale.trim()
    }
    const resolved = resolveLocale(currentSettings.language, lastHostLocale)
    setCurrentLocale(resolved)
    return resolved
  }

  syncLocale()

  function cleanJson<T>(value: T): T {
    return value === undefined ? (undefined as T) : (JSON.parse(JSON.stringify(value)) as T)
  }

  function post(type: string, payload?: unknown): void {
    try {
      orca.panels.post(type, payload === undefined ? undefined : cleanJson(payload))
    } catch {
      // 面板未打开时静默忽略
    }
  }

  const handlePanel: typeof orca.panels.handle = (name, handler) =>
    orca.panels.handle(name, async (input, context) => {
      const result = await handler(input, context)
      return cleanJson(result)
    })

  function getHostStatesSnapshot(): Record<string, HostStatusSnapshot> {
    const out: Record<string, HostStatusSnapshot> = {}
    for (const [hostId, st] of hostStates.entries()) {
      if (st.state === 'connected' && !pool.has(hostId)) {
        const dropped: HostStatusSnapshot = {
          ...st,
          state: 'disconnected'
        }
        hostStates.set(hostId, dropped)
        out[hostId] = dropped
      } else {
        out[hostId] = st
      }
    }
    return out
  }

  function setHostState(host: HostProfile, state: HostStatusSnapshot['state'], error?: string): HostStatusSnapshot {
    const snap: HostStatusSnapshot = {
      hostId: host.id,
      hostName: host.name,
      state,
      ignoreHostKeyMismatch: Boolean(host.ignoreHostKeyMismatch),
      ...(error ? { error } : {})
    }
    hostStates.set(host.id, snap)
    post('hostStates.updated', getHostStatesSnapshot())
    updateStatusBar(transferManager.getSnapshot())
    return snap
  }

  function updateStatusBar(snap: TransferSnapshot): void {
    const connectedCount = pool.getConnectedHostIds().length
    if (snap.activeCount > 0) {
      const activeItems = snap.items.filter((i) => i.status === 'active')
      const totalSpeed = activeItems.reduce((sum, i) => sum + i.speedBps, 0)
      const totalBytes = activeItems.reduce((sum, i) => sum + i.totalBytes, 0)
      const doneBytes = activeItems.reduce((sum, i) => sum + i.transferredBytes, 0)
      const pct = totalBytes > 0 ? Math.round((doneBytes / totalBytes) * 100) : 0
      void orca.host
        .call('statusBar.update', {
          id: 'sftp-status',
          text: MSG.statusBar.activeText(snap.activeCount, pct),
          tooltip: MSG.statusBar.activeTooltip(
            connectedCount,
            snap.activeCount,
            snap.queuedCount,
            formatBytes(totalSpeed)
          ),
          tone: 'accent'
        })
        .catch(() => undefined)
      return
    }
    if (snap.errorCount > 0) {
      void orca.host
        .call('statusBar.update', {
          id: 'sftp-status',
          text: MSG.statusBar.errorText(snap.errorCount),
          tooltip: MSG.statusBar.errorTooltip(connectedCount, snap.errorCount),
          tone: 'danger'
        })
        .catch(() => undefined)
      return
    }
    void orca.host
      .call('statusBar.update', {
        id: 'sftp-status',
        text: connectedCount > 0 ? `SFTP (${connectedCount})` : MSG.statusBarIdle,
        tooltip:
          connectedCount > 0
            ? MSG.statusBar.connectedTooltip(connectedCount)
            : MSG.statusBar.idleTooltip,
        tone: connectedCount > 0 ? 'success' : 'neutral'
      })
      .catch(() => undefined)
  }

  const transferManager = new TransferManager({
    maxConcurrent: currentSettings.maxConcurrentTransfers,
    resolveAdapter: (hostId) => toTransferAdapter(getConnectedConnOrThrow(hostId)),
    onSnapshot: (snap) => {
      post('transfers.updated', snap)
      updateStatusBar(snap)
    },
    onQueueComplete: (okCount, errorCount, skippedCount) => {
      if (!currentSettings.notifyOnQueueComplete) return
      void orca.host
        .call('notifications.show', {
          title: MSG.transfer.queueCompleteTitle,
          body: MSG.transfer.queueCompleteBody(okCount, errorCount, skippedCount)
        })
        .catch(() => undefined)
    }
  })
  activeTransferManager = transferManager

  async function loadManualHosts(): Promise<HostProfile[]> {
    const raw = await orca.storage.get<HostProfile[]>(STORAGE_MANUAL_HOSTS)
    return Array.isArray(raw) ? raw : []
  }

  async function saveManualHosts(hosts: HostProfile[]): Promise<void> {
    await orca.storage.set(STORAGE_MANUAL_HOSTS, cleanJson(hosts))
  }

  async function loadBookmarks(): Promise<BookmarkEntry[]> {
    const raw = await orca.storage.get<BookmarkEntry[]>(STORAGE_BOOKMARKS)
    return Array.isArray(raw) ? raw : []
  }

  async function loadSession(): Promise<PersistedSessionState> {
    const raw = await orca.storage.get<Partial<PersistedSessionState>>(STORAGE_SESSION)
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_SESSION }
    return {
      ...DEFAULT_SESSION,
      ...raw,
      remotePathsByHost:
        raw.remotePathsByHost && typeof raw.remotePathsByHost === 'object' ? raw.remotePathsByHost : {}
    }
  }

  async function loadHostSecrets(hostId: string): Promise<ConnectionSecrets> {
    const raw = await orca.secrets.get(`${SECRET_PREFIX}${hostId}`)
    if (!raw) return {}
    try {
      const parsed = JSON.parse(raw) as ConnectionSecrets
      return {
        password: typeof parsed.password === 'string' ? parsed.password : undefined,
        passphrase: typeof parsed.passphrase === 'string' ? parsed.passphrase : undefined
      }
    } catch {
      return { password: raw }
    }
  }

  async function saveHostSecrets(hostId: string, secrets: ConnectionSecrets): Promise<boolean> {
    const clean: ConnectionSecrets = {}
    if (secrets.password) clean.password = secrets.password
    if (secrets.passphrase) clean.passphrase = secrets.passphrase
    if (!clean.password && !clean.passphrase) {
      await orca.secrets.delete(`${SECRET_PREFIX}${hostId}`)
      return false
    }
    await orca.secrets.set(`${SECRET_PREFIX}${hostId}`, JSON.stringify(clean))
    return true
  }

  async function refreshHosts(): Promise<HostProfile[]> {
    const manual = await loadManualHosts()
    cachedHosts = await discoverAllHosts(manual)
    for (const h of cachedHosts) {
      if (!hostStates.has(h.id)) {
        hostStates.set(h.id, {
          hostId: h.id,
          hostName: h.name,
          state: pool.has(h.id) ? 'connected' : 'disconnected',
          ignoreHostKeyMismatch: Boolean(h.ignoreHostKeyMismatch)
        })
      } else {
        const cur = hostStates.get(h.id)!
        hostStates.set(h.id, {
          ...cur,
          hostName: h.name,
          ignoreHostKeyMismatch: Boolean(h.ignoreHostKeyMismatch)
        })
      }
    }
    post('hosts.updated', { hosts: cachedHosts })
    post('hostStates.updated', getHostStatesSnapshot())
    return cachedHosts
  }

  async function getHostOrThrow(hostId: string): Promise<HostProfile> {
    if (cachedHosts.length === 0) await refreshHosts()
    const found = cachedHosts.find((h) => h.id === hostId)
    if (!found) throw new Error(MSG.errors.hostNotFound)
    return found
  }

  function getConnectedConnOrThrow(hostId?: string): SftpConnection {
    if (!hostId) throw new Error(MSG.errors.hostNotConnected)
    const conn = pool.get(hostId)
    if (!conn || !conn.isAlive) throw new Error(MSG.errors.hostNotConnected)
    return conn
  }

  async function getWorkspaceHint(): Promise<WorkspaceHint | null> {
    try {
      const [ctx, listRes] = await Promise.all([
        orca.host.call('workspace.readContext').catch(() => null),
        orca.host.call('workspace.list').catch(() => ({ workspaces: [], truncated: false }))
      ])
      if (!ctx || !listRes.workspaces.length) return null
      const matched =
        (ctx.workspaceId && listRes.workspaces.find((w) => w.id === ctx.workspaceId)) ||
        listRes.workspaces.find((w) => w.name === ctx.displayName) ||
        null
      return toWorkspaceHint(matched, cachedHosts)
    } catch {
      return null
    }
  }

  async function openMainEditorTab(): Promise<{
    opened: true
    workspaceId: string
    path: string
  }> {
    const [ctx, listRes] = await Promise.all([
      orca.host.call('workspace.readContext').catch(() => null),
      orca.host.call('workspace.list').catch(() => ({ workspaces: [], truncated: false }))
    ])

    const isLocalWorkspace = (ws: OrcaWorkspaceListItem): boolean =>
      Boolean(ws.path?.trim()) && (!ws.hostId || ws.hostId === 'local')

    const focusedWorkspace =
      ctx && listRes.workspaces.length > 0
        ? (ctx.workspaceId && listRes.workspaces.find((w) => w.id === ctx.workspaceId)) ||
          listRes.workspaces.find((w) => w.name === ctx.displayName) ||
          null
        : null

    const targetWorkspace =
      (focusedWorkspace && isLocalWorkspace(focusedWorkspace) ? focusedWorkspace : null) ||
      listRes.workspaces.find(isLocalWorkspace) ||
      null

    if (!targetWorkspace) {
      const msg = MSG.errors.noLocalWorkspace
      orca.log(`打开主面板失败：${msg}`)
      void orca.host
        .call('notifications.show', {
          title: MSG.appTitle,
          body: msg
        })
        .catch(() => undefined)
      throw new Error(msg)
    }

    const orcaDir = path.join(targetWorkspace.path, '.orca')
    const gitignorePath = path.join(orcaDir, '.gitignore')
    const entryFilePath = path.join(orcaDir, 'sftp.orcasftp')

    await fs.mkdir(orcaDir, { recursive: true })
    try {
      await fs.writeFile(gitignorePath, '*\n', { encoding: 'utf8', flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err
    }
    try {
      await fs.writeFile(
        entryFilePath,
        `${JSON.stringify({ type: 'orca-sftp-workspace' }, null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx' }
      )
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err
    }

    // 若目标工作区非当前聚焦工作区，先切换过去再打开标签页
    if (!focusedWorkspace || focusedWorkspace.id !== targetWorkspace.id) {
      await orca.host.call('workspace.open', { workspaceId: targetWorkspace.id }).catch(() => undefined)
    }

    const relativeEntryPath = '.orca/sftp.orcasftp'
    let openedPath = relativeEntryPath
    try {
      await orca.host.call('editor.open', { workspaceId: targetWorkspace.id, path: relativeEntryPath })
    } catch (err) {
      const code = (err as { code?: string } | null)?.code
      if (code === 'capability_denied' || code === 'not_permitted' || code === 'unavailable') {
        orca.log(`打开主面板失败 (${code}): ${err instanceof Error ? err.message : String(err)}`)
        throw err
      }
      await orca.host.call('editor.open', { workspaceId: targetWorkspace.id, path: entryFilePath })
      openedPath = entryFilePath
    }

    return { opened: true, workspaceId: targetWorkspace.id, path: openedPath }
  }

  async function connectHostInternal(
    host: HostProfile,
    overrideSecrets?: ConnectionSecrets
  ): Promise<{ hostState: HostStatusSnapshot; homePath: string }> {
    const storedSecrets = await loadHostSecrets(host.id)
    const mergedSecrets: ConnectionSecrets = {
      password: overrideSecrets?.password ?? storedSecrets.password,
      passphrase: overrideSecrets?.passphrase ?? storedSecrets.passphrase
    }

    setHostState(host, 'connecting')
    orca.log(
      `尝试连接 ${host.name} (${host.username}@${host.hostname}:${host.port}, source=${host.source}, authType=${host.authType}, hasPassword=${Boolean(mergedSecrets.password)}, ignoreHostKey=${Boolean(host.ignoreHostKeyMismatch)})`
    )
    try {
      const conn = await pool.connect(host, mergedSecrets, { allHosts: cachedHosts })
      conn.onClose(() => {
        tailSessions.stopByHost(host.id)
        setHostState(host, 'disconnected')
      })
      const homePath = await conn.getHomeDir()
      const hostState = setHostState(host, 'connected')
      return { hostState, homePath }
    } catch (err) {
      if (err instanceof HostKeyVerificationError) {
        orca.log(`主机指纹待确认 (${host.name} ${host.hostname}:${host.port}): ${err.prompt.kind}`)
        setHostState(host, 'disconnected')
        throw err
      }
      const message = err instanceof Error ? err.message : String(err)
      orca.log(`连接失败 (${host.name} ${host.hostname}:${host.port}): ${message}`)
      setHostState(host, 'disconnected', message)
      throw err
    }
  }

  // 初始化设置并监听变更
  void orca.settings
    .get()
    .then((raw) => {
      currentSettings = normalizeSettings(raw)
      syncLocale()
      transferManager.setMaxConcurrent(currentSettings.maxConcurrentTransfers)
      updateStatusBar(transferManager.getSnapshot())
      post('settings.updated', currentSettings)
    })
    .catch(() => undefined)

  activeDisposers.push(
    orca.settings.onDidChange(() => {
      void orca.settings
        .get()
        .then((raw) => {
          currentSettings = normalizeSettings(raw)
          syncLocale()
          transferManager.setMaxConcurrent(currentSettings.maxConcurrentTransfers)
          updateStatusBar(transferManager.getSnapshot())
          post('settings.updated', currentSettings)
        })
        .catch(() => undefined)
    })
  )

  // 监听工作区切换事件
  activeDisposers.push(
    orca.events.on('workspace.changed', () => {
      void getWorkspaceHint().then((hint) => post('workspace.updated', hint))
    })
  )

  // 注册宿主命令
  activeDisposers.push(
    orca.commands.register('sftp.openMain', async () => {
      return openMainEditorTab()
    }),
    orca.commands.register('sftp.status', () => {
      const snap = transferManager.getSnapshot()
      const connectedCount = pool.getConnectedHostIds().length
      void orca.host
        .call('notifications.show', {
          title: MSG.statusBar.statusSummaryTitle,
          body: MSG.statusBar.statusSummaryBody(
            connectedCount,
            snap.activeCount,
            snap.queuedCount,
            snap.pausedCount,
            snap.errorCount
          )
        })
        .catch(() => undefined)
      return snap
    }),
    orca.commands.register('sftp.pauseAll', () => {
      transferManager.pauseAll()
      return transferManager.getSnapshot()
    }),
    orca.commands.register('sftp.resumeAll', () => {
      transferManager.resumeAll()
      return transferManager.getSnapshot()
    }),
    orca.commands.register('sftp.refreshHosts', async () => {
      const hosts = await refreshHosts()
      void orca.host
        .call('notifications.show', {
          title: MSG.appTitle,
          body: MSG.statusBar.refreshedHostsBody(hosts.length)
        })
        .catch(() => undefined)
      return { count: hosts.length }
    })
  )

  // 注册 Panel RPC 处理器（统一经 cleanJson 剥离 undefined，满足 Orca JsonValue 严格校验）
  activeDisposers.push(
    handlePanel('app.bootstrap', async (input) => {
      const [rawSettings, hosts, bookmarks, session] = await Promise.all([
        orca.settings.get().catch(() => ({})),
        refreshHosts(),
        loadBookmarks(),
        loadSession()
      ])
      currentSettings = normalizeSettings(rawSettings)
      const locale = syncLocale(input?.locale)
      transferManager.setMaxConcurrent(currentSettings.maxConcurrentTransfers)
      const workspaceHint = await getWorkspaceHint()
      updateStatusBar(transferManager.getSnapshot())
      return {
        locale,
        localHome: getLocalHome(),
        settings: currentSettings,
        hosts,
        hostStates: getHostStatesSnapshot(),
        transfers: transferManager.getSnapshot(),
        bookmarks,
        workspaceHint,
        session
      }
    }),

    handlePanel('settings.setLanguage', async ({ language, hostLocale }) => {
      const nextLanguage = normalizeLanguageSetting(language)
      await orca.settings.set('language', nextLanguage).catch(() => undefined)
      currentSettings = { ...currentSettings, language: nextLanguage }
      const locale = syncLocale(hostLocale)
      updateStatusBar(transferManager.getSnapshot())
      post('settings.updated', currentSettings)
      return { settings: currentSettings, locale }
    }),

    handlePanel('session.save', async (partial) => {
      const cur = await loadSession()
      const next: PersistedSessionState = {
        ...cur,
        ...partial,
        remotePathsByHost: {
          ...cur.remotePathsByHost,
          ...(partial.remotePathsByHost ?? {})
        }
      }
      await orca.storage.set(STORAGE_SESSION, cleanJson(next))
      return { session: next }
    }),

    handlePanel('hosts.list', async (input) => {
      const hosts = input?.refresh || cachedHosts.length === 0 ? await refreshHosts() : cachedHosts
      return { hosts, hostStates: getHostStatesSnapshot() }
    }),

    handlePanel('hosts.save', async (input: SaveHostInput) => {
      const manual = await loadManualHosts()
      const id = input.id?.startsWith('manual:') ? input.id : `manual:${crypto.randomUUID()}`
      const existingIdx = manual.findIndex((h) => h.id === id)
      const existing = existingIdx >= 0 ? manual[existingIdx] : undefined

      let hasSecret = existing?.hasSecret ?? false
      if (input.clearSecret) {
        await orca.secrets.delete(`${SECRET_PREFIX}${id}`)
        hasSecret = false
      } else if ((input.password && input.password.length > 0) || (input.passphrase && input.passphrase.length > 0)) {
        const curSecrets = await loadHostSecrets(id)
        const nextSecrets: ConnectionSecrets = {
          password: input.password && input.password.length > 0 ? input.password : curSecrets.password,
          passphrase: input.passphrase && input.passphrase.length > 0 ? input.passphrase : curSecrets.passphrase
        }
        hasSecret = await saveHostSecrets(id, nextSecrets)
      }

      const host: HostProfile = {
        id,
        name: input.name.trim() || input.hostname.trim(),
        hostname: input.hostname.trim(),
        port: clampInt(input.port, 22, 1, 65535),
        username: input.username.trim() || 'root',
        source: 'manual',
        authType: input.authType,
        ...(input.identityFile?.trim() ? { identityFile: input.identityFile.trim() } : {}),
        ...(input.proxyJump?.trim() ? { proxyJump: input.proxyJump.trim() } : {}),
        ...(input.defaultRemotePath?.trim() ? { defaultRemotePath: input.defaultRemotePath.trim() } : {}),
        ignoreHostKeyMismatch: Boolean(input.ignoreHostKeyMismatch),
        hasSecret
      }

      if (existingIdx >= 0) {
        manual[existingIdx] = host
      } else {
        manual.push(host)
      }

      await saveManualHosts(manual)
      // 若已连接且关键配置变更，允许保留现有或由用户重连；先刷新主机列表
      const hosts = await refreshHosts()
      return { host, hosts }
    }),

    handlePanel('hosts.delete', async ({ hostId }) => {
      pool.disconnect(hostId)
      tailSessions.stopByHost(hostId)
      const manual = await loadManualHosts()
      const filtered = manual.filter((h) => h.id !== hostId)
      await saveManualHosts(filtered)
      await orca.secrets.delete(`${SECRET_PREFIX}${hostId}`)
      hostStates.delete(hostId)
      const hosts = await refreshHosts()
      return { hosts }
    }),

    handlePanel('connection.connect', async ({ hostId, password, passphrase, rememberPassword }) => {
      const host = await getHostOrThrow(hostId)
      // 若之前存在残留连接，先彻底清理（满足同 IP 换机后不复用旧连接缓存）
      if (pool.has(hostId)) {
        pool.disconnect(hostId)
      }
      try {
        const res = await connectHostInternal(host, { password, passphrase })
        if (rememberPassword && (password || passphrase)) {
          const curSecrets = await loadHostSecrets(hostId)
          await saveHostSecrets(hostId, {
            password: password || curSecrets.password,
            passphrase: passphrase || curSecrets.passphrase
          })
          if (hostId.startsWith('manual:')) {
            const manual = await loadManualHosts()
            const target = manual.find((h) => h.id === hostId)
            if (target && !target.hasSecret) {
              target.hasSecret = true
              await saveManualHosts(manual)
              await refreshHosts()
            }
          }
        }
        return { ok: true as const, ...res }
      } catch (err) {
        if (err instanceof HostKeyVerificationError) {
          return { ok: false as const, hostKeyPrompt: err.prompt }
        }
        throw err
      }
    }),

    handlePanel('connection.confirmHostKey', async ({ hostId, mode, prompt, password, passphrase, rememberPassword }) => {
      const host = await getHostOrThrow(hostId)
      if (mode === 'replace') {
        await replaceKnownHostKey(
          prompt.knownHostsPath,
          prompt.hostKeyTarget,
          prompt.algorithm,
          prompt.publicKeyBase64
        )
      } else {
        await trustKnownHostKey(
          prompt.knownHostsPath,
          prompt.hostKeyTarget,
          prompt.algorithm,
          prompt.publicKeyBase64
        )
      }
      const res = await connectHostInternal(host, { password, passphrase })
      if (rememberPassword && (password || passphrase)) {
        const curSecrets = await loadHostSecrets(hostId)
        await saveHostSecrets(hostId, {
          password: password || curSecrets.password,
          passphrase: passphrase || curSecrets.passphrase
        })
        if (hostId.startsWith('manual:')) {
          const manual = await loadManualHosts()
          const target = manual.find((h) => h.id === hostId)
          if (target && !target.hasSecret) {
            target.hasSecret = true
            await saveManualHosts(manual)
            await refreshHosts()
          }
        }
      }
      return { ok: true as const, ...res }
    }),

    handlePanel('connection.disconnect', async ({ hostId }) => {
      tailSessions.stopByHost(hostId)
      pool.disconnect(hostId)
      const host = cachedHosts.find((h) => h.id === hostId)
      if (host) {
        setHostState(host, 'disconnected')
      } else {
        hostStates.delete(hostId)
        post('hostStates.updated', getHostStatesSnapshot())
      }
      return { hostStates: getHostStatesSnapshot() }
    }),

    handlePanel('fs.list', async ({ side, hostId, path: targetPath, fallbackToHome }) => {
      if (side === 'local') {
        return listLocalDir(targetPath, fallbackToHome)
      }
      const conn = getConnectedConnOrThrow(hostId)
      const reqPath = targetPath?.trim()
      if (!reqPath) {
        const home = await conn.getHomeDir()
        const entries = await conn.listDir(home)
        return { path: home, entries }
      }
      try {
        const entries = await conn.listDir(reqPath)
        return { path: posixNormalize(reqPath), entries }
      } catch (err) {
        if (fallbackToHome && isMissingRemoteError(err)) {
          const home = await conn.getHomeDir()
          const entries = await conn.listDir(home)
          return {
            path: home,
            entries,
            fallbackFrom: reqPath,
            notice: MSG.browser.fallbackNotice(reqPath)
          }
        }
        throw err
      }
    }),

    handlePanel('fs.mkdir', async ({ side, hostId, parentPath, name }) => {
      if (side === 'local') {
        return { path: await mkdirLocal(parentPath, name) }
      }
      const conn = getConnectedConnOrThrow(hostId)
      const createdPath = await conn.mkdir(parentPath, name)
      return { path: createdPath }
    }),

    handlePanel('fs.createFile', async ({ side, hostId, parentPath, name }) => {
      if (side === 'local') {
        return { path: await createFileLocal(parentPath, name) }
      }
      const conn = getConnectedConnOrThrow(hostId)
      const createdPath = await conn.createFile(parentPath, name)
      return { path: createdPath }
    }),

    handlePanel('fs.rename', async ({ side, hostId, oldPath, newName }) => {
      if (side === 'local') {
        return { path: await renameLocal(oldPath, newName) }
      }
      const conn = getConnectedConnOrThrow(hostId)
      const renamedPath = await conn.rename(oldPath, newName)
      return { path: renamedPath }
    }),

    handlePanel('fs.delete', async ({ side, hostId, paths }) => {
      orca.log(`执行删除 (${side}, count=${paths.length}): ${paths.slice(0, 3).join(', ')}`)
      try {
        if (side === 'local') {
          return { deletedCount: await deleteLocal(paths) }
        }
        const conn = getConnectedConnOrThrow(hostId)
        let deletedCount = 0
        for (const p of paths) {
          await conn.deleteRecursive(p)
          deletedCount += 1
        }
        return { deletedCount }
      } catch (err) {
        orca.log(`删除失败 (${side}): ${err instanceof Error ? err.message : String(err)}`)
        throw err
      }
    }),

    handlePanel('fs.chmod', async ({ hostId, path: targetPath, mode }) => {
      const conn = getConnectedConnOrThrow(hostId)
      await conn.chmod(targetPath, mode)
      return { ok: true as const }
    }),

    handlePanel('bookmarks.add', async ({ hostId, label, path: bmPath }) => {
      const list = await loadBookmarks()
      const cleanPath = bmPath.trim()
      if (!list.some((b) => b.hostId === hostId && b.path === cleanPath)) {
        list.push({
          id: crypto.randomUUID(),
          hostId,
          label: label.trim() || cleanPath,
          path: cleanPath
        })
        await orca.storage.set(STORAGE_BOOKMARKS, list)
      }
      return { bookmarks: list }
    }),

    handlePanel('bookmarks.remove', async ({ id }) => {
      const list = await loadBookmarks()
      const next = list.filter((b) => b.id !== id)
      await orca.storage.set(STORAGE_BOOKMARKS, next)
      return { bookmarks: next }
    }),

    handlePanel('transfer.checkConflicts', async ({ direction, hostId, sourcePaths, targetDir }) => {
      const conn = getConnectedConnOrThrow(hostId)
      const conflicts = await transferManager.checkConflicts({
        direction,
        adapter: toTransferAdapter(conn),
        sourcePaths,
        targetDir
      })
      return { conflicts }
    }),

    handlePanel('transfer.enqueue', async ({ direction, hostId, sourcePaths, targetDir, conflictResolution }) => {
      const host = await getHostOrThrow(hostId)
      const conn = getConnectedConnOrThrow(hostId)
      const snapshot = await transferManager.enqueue({
        direction,
        hostId,
        hostName: host.name,
        adapter: toTransferAdapter(conn),
        sourcePaths,
        targetDir,
        conflictResolution
      })
      return { snapshot }
    }),

    handlePanel('transfer.action', async ({ action, id }) => {
      switch (action) {
        case 'pause':
          if (id) transferManager.pause(id)
          break
        case 'resume':
          if (id) transferManager.resume(id)
          break
        case 'cancel':
          if (id) transferManager.cancel(id)
          break
        case 'retry':
          if (id) transferManager.retry(id)
          break
        case 'pauseAll':
          transferManager.pauseAll()
          break
        case 'resumeAll':
          transferManager.resumeAll()
          break
        case 'clearCompleted':
          transferManager.clearCompleted()
          break
      }
      return { snapshot: transferManager.getSnapshot() }
    }),

    handlePanel('editor.open', async ({ side, hostId, path: filePath }) => {
      if (side === 'local') {
        return readLocalText(filePath, currentSettings.maxEditableFileKB)
      }
      const conn = getConnectedConnOrThrow(hostId)
      return conn.readText(filePath, currentSettings.maxEditableFileKB)
    }),

    handlePanel(
      'editor.save',
      async ({ side, hostId, path: filePath, content, lineEnding, expectedHash, force, recreate }) => {
        if (side === 'local') {
          const res = await writeLocalText(filePath, content, lineEnding, {
            expectedHash,
            force,
            recreate,
            maxCheckKB: currentSettings.maxEditableFileKB
          })
          return { ok: true as const, size: res.size, contentHash: res.contentHash }
        }
        const conn = getConnectedConnOrThrow(hostId)
        const res = await conn.writeText(filePath, content, lineEnding, {
          expectedHash,
          force,
          recreate,
          maxCheckKB: currentSettings.maxEditableFileKB
        })
        return { ok: true as const, size: res.size, contentHash: res.contentHash }
      }
    ),

    handlePanel('tail.start', async ({ side, hostId, path: filePath }) => {
      let sessionId = ''
      const onLines = (lines: string[]) => {
        if (sessionId && lines.length > 0) {
          post('tail.chunk', { sessionId, lines })
        }
      }
      const onEnd = (reason?: string) => {
        if (sessionId) {
          tailSessions.stop(sessionId)
          post('tail.ended', { sessionId, reason })
        }
      }

      if (side === 'local') {
        const handle = await startLocalTail(filePath, onLines, onEnd)
        sessionId = tailSessions.register(null, handle.stop)
        return { sessionId, initialLines: handle.initialLines }
      }

      const conn = getConnectedConnOrThrow(hostId)
      const handle = await conn.startTail(filePath, onLines, onEnd)
      sessionId = tailSessions.register(hostId ?? null, handle.stop)
      return { sessionId, initialLines: handle.initialLines }
    }),

    handlePanel('tail.stop', async ({ sessionId }) => {
      tailSessions.stop(sessionId)
      return { ok: true as const }
    })
  )

  updateStatusBar(transferManager.getSnapshot())
  orca.log('Orca SFTP worker activated')
}

export async function deactivate(): Promise<void> {
  for (const disposable of activeDisposers) {
    try {
      disposable.dispose()
    } catch {
      // 忽略清理异常
    }
  }
  activeDisposers = []

  activeTailSessions?.stopAll()
  activeTailSessions = null

  activeTransferManager?.shutdown()
  activeTransferManager = null

  activePool?.disconnectAll()
  activePool = null
}
