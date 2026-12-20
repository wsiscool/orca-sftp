import { render } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { PluginRequestArgs, PluginRequestOutput, PluginRequests } from 'orca'
import '../protocol.ts'
import {
  DEFAULT_PLUGIN_SETTINGS,
  type BookmarkEntry,
  type ConflictResolution,
  type EditorFilePayload,
  type FileEntry,
  type HostKeyPrompt,
  type HostProfile,
  type HostSource,
  type HostStatusSnapshot,
  type LayoutMode,
  type LineEnding,
  type PersistedSessionState,
  type PluginUserSettings,
  type ResolvedLocale,
  type SaveHostInput,
  type Side,
  type TailChunkEvent,
  type TailEndedEvent,
  type TransferConflict,
  type TransferDirection,
  type TransferSnapshot,
  type WorkspaceHint
} from '../shared/types.ts'
import { getMessages, resolveLocale, setCurrentLocale } from '../shared/messages.ts'
import { LocaleContext } from './i18n.tsx'
import { FilePane } from './components/FilePane.tsx'
import { HostManagerModal } from './components/HostManagerModal.tsx'
import { HostKeyModal } from './components/HostKeyModal.tsx'
import { ConflictModal } from './components/ConflictModal.tsx'
import { QuickEditorModal } from './components/QuickEditorModal.tsx'
import { LogTailModal } from './components/LogTailModal.tsx'
import {
  ChmodModal,
  DeleteConfirmModal,
  PasswordPromptModal,
  PromptInputModal
} from './components/CommonModals.tsx'
import { TransferPanel, TransferStrip, type TransferActionType } from './components/TransferPanel.tsx'

function cleanJson<T>(value: T): T {
  return value === undefined ? (undefined as T) : (JSON.parse(JSON.stringify(value)) as T)
}

function requestWorker<K extends keyof PluginRequests>(
  name: K,
  ...args: PluginRequestArgs<K>
): Promise<PluginRequestOutput<K>> {
  const [input, options] = args
  if (input === undefined) {
    return (orca.plugin.request as (n: K) => Promise<PluginRequestOutput<K>>)(name)
  }
  return (
    orca.plugin.request as (n: K, i: unknown, o?: unknown) => Promise<PluginRequestOutput<K>>
  )(name, cleanJson(input), options)
}

const EMPTY_TRANSFERS: TransferSnapshot = {
  items: [],
  activeCount: 0,
  queuedCount: 0,
  pausedCount: 0,
  errorCount: 0,
  completedCount: 0,
  skippedCount: 0,
  maxConcurrent: DEFAULT_PLUGIN_SETTINGS.maxConcurrentTransfers
}

const DEFAULT_SETTINGS: PluginUserSettings = DEFAULT_PLUGIN_SETTINGS

const NARROW_BREAKPOINT = 640
const MAX_TAIL_LINES = 5000

interface ToastItem {
  id: number
  tone: 'info' | 'success' | 'warning' | 'error'
  text: string
}

interface PendingConflictState {
  direction: TransferDirection
  hostId: string
  hostName: string
  sourcePaths: string[]
  targetDir: string
  conflicts: TransferConflict[]
}

interface TailModalState {
  sessionId: string
  title: string
  path: string
  lines: string[]
  running: boolean
  endedReason?: string
}

type PromptActionState =
  | { kind: 'mkdir'; side: Side; parentPath: string }
  | { kind: 'createFile'; side: Side; parentPath: string }
  | { kind: 'rename'; side: Side; entry: FileEntry }

interface DeleteActionState {
  side: Side
  entries: FileEntry[]
}

function defaultBookmarkLabel(targetPath: string): string {
  const cleaned = targetPath.replace(/[\\/]+$/, '')
  if (!cleaned) return targetPath
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  return idx >= 0 && idx < cleaned.length - 1 ? cleaned.slice(idx + 1) : cleaned
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  return String(err)
}

function getHostLocaleHint(): string {
  return orca.locale || (typeof navigator !== 'undefined' ? navigator.language : '') || 'en'
}

function App() {
  const shellRef = useRef<HTMLDivElement>(null)
  const splitViewRef = useRef<HTMLDivElement>(null)

  const [locale, setLocale] = useState<ResolvedLocale>(() => {
    const initial = resolveLocale(DEFAULT_SETTINGS.language, getHostLocaleHint())
    setCurrentLocale(initial)
    return initial
  })
  const localeRef = useRef<ResolvedLocale>(locale)
  localeRef.current = locale
  setCurrentLocale(locale)
  const msg = getMessages(locale)

  const [bootstrapped, setBootstrapped] = useState(false)
  const [containerWidth, setContainerWidth] = useState<number>(() => window.innerWidth || 800)

  // 全局配置与主机状态
  const [localHome, setLocalHome] = useState('')
  const [settings, setSettings] = useState<PluginUserSettings>(DEFAULT_SETTINGS)
  const [hosts, setHosts] = useState<HostProfile[]>([])
  const [hostStates, setHostStates] = useState<Record<string, HostStatusSnapshot>>({})
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null)
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>([])
  const [workspaceHint, setWorkspaceHint] = useState<WorkspaceHint | null>(null)

  // 布局与标签页
  const [layoutPref, setLayoutPref] = useState<LayoutMode>(DEFAULT_SETTINGS.defaultLayout)
  const hasExplicitLayoutRef = useRef(false)
  const [activeTab, setActiveTab] = useState<'local' | 'remote' | 'transfers'>('local')
  const [splitRatio, setSplitRatio] = useState(0.5)
  const [draggingSplit, setDraggingSplit] = useState(false)
  const [showHidden, setShowHidden] = useState(DEFAULT_SETTINGS.showHiddenFiles)

  // 本地目录状态
  const [localPath, setLocalPath] = useState('')
  const [localEntries, setLocalEntries] = useState<FileEntry[]>([])
  const [localLoading, setLocalLoading] = useState(false)
  const [localNotice, setLocalNotice] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  // 远程目录状态
  const [remotePathsByHost, setRemotePathsByHost] = useState<Record<string, string>>({})
  const [remotePath, setRemotePath] = useState('')
  const [remoteEntries, setRemoteEntries] = useState<FileEntry[]>([])
  const [remoteLoading, setRemoteLoading] = useState(false)
  const [remoteNotice, setRemoteNotice] = useState<string | null>(null)
  const [remoteError, setRemoteError] = useState<string | null>(null)

  // 传输队列与抽屉
  const [transfers, setTransfers] = useState<TransferSnapshot>(EMPTY_TRANSFERS)
  const [transferDrawerExpanded, setTransferDrawerExpanded] = useState(false)
  const seenErrorIdsRef = useRef<Set<string>>(new Set())
  const seenCompletedIdsRef = useRef<Set<string>>(new Set())

  // 各类弹窗状态
  const [hostManagerOpen, setHostManagerOpen] = useState(false)
  const [hostActionBusy, setHostActionBusy] = useState(false)
  const [hostKeyPrompt, setHostKeyPrompt] = useState<HostKeyPrompt | null>(null)
  const [hostKeyBusy, setHostKeyBusy] = useState(false)
  const [pendingConflict, setPendingConflict] = useState<PendingConflictState | null>(null)
  const [conflictBusy, setConflictBusy] = useState(false)
  const [editorFile, setEditorFile] = useState<EditorFilePayload | null>(null)
  const [tailModal, setTailModal] = useState<TailModalState | null>(null)
  const [promptAction, setPromptAction] = useState<PromptActionState | null>(null)
  const [deleteAction, setDeleteAction] = useState<DeleteActionState | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const deleteReqIdRef = useRef(0)
  const pendingAuthRef = useRef<{ hostId: string; password?: string; rememberPassword?: boolean } | null>(null)
  const localListSeqRef = useRef(0)
  const remoteListSeqRef = useRef(0)
  const tailSessionIdRef = useRef<string | null>(null)
  const [chmodEntry, setChmodEntry] = useState<FileEntry | null>(null)
  const [passwordPrompt, setPasswordPrompt] = useState<{
    hostId: string
    hostName: string
    targetLabel: string
    errorHint?: string
  } | null>(null)
  const [modalBusy, setModalBusy] = useState(false)

  // Toast 通知
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastSeqRef = useRef(1)

  const pushToast = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = toastSeqRef.current++
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 3600)
  }, [])

  // 用 ref 保持最新引用，供消息事件回调使用
  const selectedHostIdRef = useRef<string | null>(null)
  selectedHostIdRef.current = selectedHostId
  const localPathRef = useRef('')
  localPathRef.current = localPath
  const remotePathRef = useRef('')
  remotePathRef.current = remotePath

  const selectedHost = useMemo(
    () => (selectedHostId ? hosts.find((h) => h.id === selectedHostId) ?? null : null),
    [hosts, selectedHostId]
  )
  const selectedHostState = selectedHostId ? hostStates[selectedHostId] : undefined
  const isRemoteConnected = selectedHostState?.state === 'connected'
  const isRemoteConnecting = selectedHostState?.state === 'connecting'
  const isNarrow = containerWidth < NARROW_BREAKPOINT
  const effectiveLayout: LayoutMode = isNarrow ? 'tabs' : layoutPref

  // 加载本地目录（带请求序号防竞态）
  const loadLocalDir = useCallback(
    async (targetPath?: string, fallbackToHome = false) => {
      const seq = ++localListSeqRef.current
      setLocalLoading(true)
      setLocalError(null)
      try {
        const res = await requestWorker('fs.list', {
          side: 'local',
          path: targetPath,
          fallbackToHome
        })
        if (localListSeqRef.current !== seq) return
        setLocalPath(res.path)
        setLocalEntries(res.entries)
        setLocalNotice(res.notice ?? null)
      } catch (err) {
        if (localListSeqRef.current !== seq) return
        setLocalError(getErrorMessage(err))
      } finally {
        if (localListSeqRef.current === seq) {
          setLocalLoading(false)
        }
      }
    },
    []
  )

  // 加载远程目录（带请求序号防竞态）
  const loadRemoteDir = useCallback(
    async (hostId: string, targetPath?: string, fallbackToHome = false) => {
      const seq = ++remoteListSeqRef.current
      setRemoteLoading(true)
      setRemoteError(null)
      try {
        const res = await requestWorker('fs.list', {
          side: 'remote',
          hostId,
          path: targetPath,
          fallbackToHome
        })
        if (selectedHostIdRef.current !== hostId || remoteListSeqRef.current !== seq) return
        setRemotePath(res.path)
        setRemoteEntries(res.entries)
        setRemoteNotice(res.notice ?? null)
        setRemotePathsByHost((prev) => (prev[hostId] === res.path ? prev : { ...prev, [hostId]: res.path }))
      } catch (err) {
        if (selectedHostIdRef.current !== hostId || remoteListSeqRef.current !== seq) return
        setRemoteError(getErrorMessage(err))
      } finally {
        if (remoteListSeqRef.current === seq) {
          setRemoteLoading(false)
        }
      }
    },
    []
  )

  // 更新传输快照，并仅在出现新的失败任务时自动展开底部抽屉（不抢占焦点）
  const applyTransferSnapshot = useCallback(
    (snapshot: TransferSnapshot, isInitial = false) => {
      setTransfers(snapshot)

      const currentErrorIds = new Set<string>()
      let hasNewError = false
      let refreshLocal = false
      let refreshRemote = false

      for (const item of snapshot.items) {
        if (item.status === 'error') {
          currentErrorIds.add(item.id)
          if (!isInitial && !seenErrorIdsRef.current.has(item.id)) {
            hasNewError = true
          }
        }
        if (item.status === 'completed') {
          if (!isInitial && !seenCompletedIdsRef.current.has(item.id)) {
            if (item.direction === 'download') refreshLocal = true
            if (item.direction === 'upload' && item.hostId === selectedHostIdRef.current) {
              refreshRemote = true
            }
          }
          seenCompletedIdsRef.current.add(item.id)
        }
      }

      seenErrorIdsRef.current = currentErrorIds

      if (hasNewError) {
        // 仅展开抽屉，不调用 focus() 抢占用户当前焦点
        setTransferDrawerExpanded(true)
      }

      if (refreshLocal && localPathRef.current) {
        void loadLocalDir(localPathRef.current, false)
      }
      if (refreshRemote && selectedHostIdRef.current && remotePathRef.current) {
        void loadRemoteDir(selectedHostIdRef.current, remotePathRef.current, false)
      }
    },
    [loadLocalDir, loadRemoteDir]
  )

  // ResizeObserver 监听面板宽度
  useEffect(() => {
    const el = shellRef.current
    if (!el) return
    setContainerWidth(el.clientWidth || window.innerWidth || 800)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // 启动 bootstrap 恢复会话与目录
  useEffect(() => {
    let cancelled = false
    const bootstrap = async () => {
      try {
        const data = await requestWorker('app.bootstrap', { locale: getHostLocaleHint() })
        if (cancelled) return

        void orca.document?.get?.().catch(() => undefined)

        const resolved = data.locale ?? resolveLocale(data.settings.language, getHostLocaleHint())
        setCurrentLocale(resolved)
        localeRef.current = resolved
        setLocale(resolved)

        setLocalHome(data.localHome)
        setSettings(data.settings)
        setShowHidden(Boolean(data.settings.showHiddenFiles))
        setHosts(data.hosts)
        setHostStates(data.hostStates)
        setBookmarks(data.bookmarks)
        setWorkspaceHint(data.workspaceHint)
        applyTransferSnapshot(data.transfers, true)

        const session = data.session
        hasExplicitLayoutRef.current = Boolean(session.layoutMode)
        const initialLayout = session.layoutMode ?? data.settings.defaultLayout ?? DEFAULT_SETTINGS.defaultLayout
        setLayoutPref(initialLayout)
        setActiveTab(session.activeTab ?? 'local')
        if (typeof session.splitRatio === 'number' && session.splitRatio >= 0.25 && session.splitRatio <= 0.75) {
          setSplitRatio(session.splitRatio)
        }
        setRemotePathsByHost(session.remotePathsByHost ?? {})

        const preferredHostId =
          (session.lastHostId && data.hosts.some((h) => h.id === session.lastHostId) && session.lastHostId) ||
          data.hosts.find((h) => data.hostStates[h.id]?.state === 'connected')?.id ||
          data.hosts[0]?.id ||
          null

        setSelectedHostId(preferredHostId)
        selectedHostIdRef.current = preferredHostId
        setBootstrapped(true)

        // 恢复本地目录（失效时回退主目录）
        const initialLocal = session.lastLocalPath || data.localHome
        void loadLocalDir(initialLocal, true)

        // 若上次主机已连接，则直接恢复远程目录
        if (preferredHostId && data.hostStates[preferredHostId]?.state === 'connected') {
          const savedRemote = session.remotePathsByHost?.[preferredHostId]
          void loadRemoteDir(preferredHostId, savedRemote, true)
        }
      } catch (err) {
        if (!cancelled) {
          pushToast(getMessages(localeRef.current).toasts.bootstrapFailed(getErrorMessage(err)), 'error')
          setBootstrapped(true)
        }
      }
    }
    void bootstrap()
    return () => {
      cancelled = true
    }
  }, [applyTransferSnapshot, loadLocalDir, loadRemoteDir, pushToast])

  // 监听 Worker 推送事件（对齐 Orca 官方 orca.plugin.on API）
  useEffect(() => {
    const disposers = [
      orca.plugin.on('hosts.updated', (raw) => {
        const payload = raw as { hosts?: HostProfile[] } | HostProfile[] | undefined
        const nextHosts = Array.isArray(payload) ? payload : payload?.hosts
        if (Array.isArray(nextHosts)) {
          setHosts(nextHosts)
          setSelectedHostId((prev) => {
            if (prev && nextHosts.some((h) => h.id === prev)) return prev
            return nextHosts[0]?.id ?? null
          })
        }
      }),
      orca.plugin.on('hostStates.updated', (raw) => {
        const payload = raw as
          | { hostStates?: Record<string, HostStatusSnapshot> }
          | Record<string, HostStatusSnapshot>
          | undefined
        const nextStates =
          payload && 'hostStates' in payload && payload.hostStates
            ? (payload.hostStates as Record<string, HostStatusSnapshot>)
            : (payload as Record<string, HostStatusSnapshot> | undefined)
        if (nextStates && typeof nextStates === 'object') {
          setHostStates(nextStates)
          const curId = selectedHostIdRef.current
          if (curId && nextStates[curId]?.state === 'disconnected') {
            setRemoteEntries([])
          }
        }
      }),
      orca.plugin.on('transfers.updated', (raw) => {
        const payload = raw as { snapshot?: TransferSnapshot } | TransferSnapshot | undefined
        const snap =
          payload && 'snapshot' in payload && payload.snapshot
            ? payload.snapshot
            : (payload as TransferSnapshot | undefined)
        if (snap && Array.isArray(snap.items)) {
          applyTransferSnapshot(snap, false)
        }
      }),
      orca.plugin.on('settings.updated', (raw) => {
        const nextSettings = raw as PluginUserSettings | undefined
        if (nextSettings && typeof nextSettings === 'object') {
          setSettings(nextSettings)
          setShowHidden(Boolean(nextSettings.showHiddenFiles))
          const nextLocale = resolveLocale(nextSettings.language, getHostLocaleHint())
          setCurrentLocale(nextLocale)
          localeRef.current = nextLocale
          setLocale(nextLocale)
          if (!hasExplicitLayoutRef.current) {
            setLayoutPref(nextSettings.defaultLayout)
          }
        }
      }),
      orca.plugin.on('workspace.updated', (raw) => {
        const nextHint = (raw as WorkspaceHint | null | undefined) ?? null
        setWorkspaceHint(nextHint)
      }),
      orca.plugin.on('tail.chunk', (raw) => {
        const event = raw as TailChunkEvent | undefined
        if (!event || !event.sessionId || !Array.isArray(event.lines)) return
        setTailModal((prev) => {
          if (!prev || prev.sessionId !== event.sessionId) return prev
          const merged = [...prev.lines, ...event.lines]
          const trimmed = merged.length > MAX_TAIL_LINES ? merged.slice(merged.length - MAX_TAIL_LINES) : merged
          return { ...prev, lines: trimmed }
        })
      }),
      orca.plugin.on('tail.ended', (raw) => {
        const event = raw as TailEndedEvent | undefined
        if (!event || !event.sessionId) return
        setTailModal((prev) => {
          if (!prev || prev.sessionId !== event.sessionId) return prev
          return { ...prev, running: false, endedReason: event.reason }
        })
      })
    ]
    return () => {
      for (const d of disposers) {
        try {
          d?.dispose?.()
        } catch {
          // 忽略卸载清理异常
        }
      }
    }
  }, [applyTransferSnapshot])

  // 防抖持久化会话状态
  useEffect(() => {
    if (!bootstrapped) return
    const timer = window.setTimeout(() => {
      const payload: Partial<PersistedSessionState> = {
        ...(hasExplicitLayoutRef.current ? { layoutMode: layoutPref } : {}),
        lastHostId: selectedHostId,
        lastLocalPath: localPath || null,
        remotePathsByHost,
        activeTab,
        splitRatio
      }
      void requestWorker('session.save', payload).catch(() => {})
    }, 350)
    return () => window.clearTimeout(timer)
  }, [bootstrapped, layoutPref, selectedHostId, localPath, remotePathsByHost, activeTab, splitRatio])

  // 分栏拖拽
  const handleStartSplitDrag = (e: MouseEvent) => {
    e.preventDefault()
    setDraggingSplit(true)
    const onMove = (moveEvent: MouseEvent) => {
      const container = splitViewRef.current
      if (!container) return
      const rect = container.getBoundingClientRect()
      if (rect.width <= 0) return
      const ratio = (moveEvent.clientX - rect.left) / rect.width
      setSplitRatio(Math.max(0.25, Math.min(0.75, ratio)))
    }
    const onUp = () => {
      setDraggingSplit(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // 连接远程主机
  const handleConnect = useCallback(
    async (hostId: string, auth?: { password?: string; rememberPassword?: boolean }) => {
      setSelectedHostId(hostId)
      selectedHostIdRef.current = hostId
      setHostActionBusy(true)
      setRemoteError(null)
      try {
        const res = await requestWorker('connection.connect', {
          hostId,
          ...(auth?.password ? { password: auth.password, rememberPassword: auth.rememberPassword } : {})
        })
        if (!res.ok) {
          pendingAuthRef.current = auth?.password
            ? { hostId, password: auth.password, rememberPassword: auth.rememberPassword }
            : null
          setPasswordPrompt(null)
          setHostKeyPrompt(res.hostKeyPrompt)
          return
        }
        pendingAuthRef.current = null
        setPasswordPrompt(null)
        setHostStates((prev) => ({ ...prev, [hostId]: res.hostState }))
        const targetHost = hosts.find((h) => h.id === hostId)
        const targetPath = remotePathsByHost[hostId] || targetHost?.defaultRemotePath || res.homePath
        await loadRemoteDir(hostId, targetPath, true)
        pushToast(getMessages(localeRef.current).toasts.connectedTo(res.hostState.hostName), 'success')
      } catch (err) {
        const message = getErrorMessage(err)
        const isAuthFailure =
          message.includes('All configured authentication methods failed') ||
          message.includes('认证失败') ||
          message.toLowerCase().includes('authentication')
        const isServerOnlyHint = message.includes('服务器仅允许') || message.includes('server only allows')
        const targetHost = hosts.find((h) => h.id === hostId)
        if (isAuthFailure && targetHost) {
          setPasswordPrompt({
            hostId,
            hostName: targetHost.name,
            targetLabel: `${targetHost.username}@${targetHost.hostname}:${targetHost.port}`,
            errorHint: auth?.password ? message : isServerOnlyHint ? message : undefined
          })
          return
        }
        setRemoteError(message)
        pushToast(getMessages(localeRef.current).toasts.connectFailed(message), 'error')
      } finally {
        setHostActionBusy(false)
      }
    },
    [hosts, remotePathsByHost, loadRemoteDir, pushToast]
  )

  // 确认主机指纹并连接
  const handleConfirmHostKey = useCallback(
    async (mode: 'trust' | 'replace') => {
      if (!hostKeyPrompt) return
      setHostKeyBusy(true)
      try {
        const hostId = hostKeyPrompt.hostId
        const savedAuth = pendingAuthRef.current?.hostId === hostId ? pendingAuthRef.current : null
        selectedHostIdRef.current = hostId
        setSelectedHostId(hostId)
        const res = await requestWorker('connection.confirmHostKey', {
          hostId,
          mode,
          prompt: hostKeyPrompt,
          ...(savedAuth?.password
            ? { password: savedAuth.password, rememberPassword: savedAuth.rememberPassword }
            : {})
        })
        pendingAuthRef.current = null
        setHostKeyPrompt(null)
        setHostStates((prev) => ({ ...prev, [hostId]: res.hostState }))
        const targetHost = hosts.find((h) => h.id === hostId)
        const targetPath = remotePathsByHost[hostId] || targetHost?.defaultRemotePath || res.homePath
        await loadRemoteDir(hostId, targetPath, true)
        pushToast(getMessages(localeRef.current).toasts.trustedAndConnected(res.hostState.hostName), 'success')
      } catch (err) {
        const message = getErrorMessage(err)
        const isAuthFailure =
          message.includes('All configured authentication methods failed') ||
          message.includes('认证失败') ||
          message.toLowerCase().includes('authentication')
        const isServerOnlyHint = message.includes('服务器仅允许') || message.includes('server only allows')
        const hostId = hostKeyPrompt.hostId
        const targetHost = hosts.find((h) => h.id === hostId)
        if (isAuthFailure && targetHost) {
          setHostKeyPrompt(null)
          setPasswordPrompt({
            hostId,
            hostName: targetHost.name,
            targetLabel: `${targetHost.username}@${targetHost.hostname}:${targetHost.port}`,
            errorHint: isServerOnlyHint ? message : undefined
          })
          return
        }
        pushToast(getMessages(localeRef.current).toasts.hostKeyConnectFailed(message), 'error')
      } finally {
        setHostKeyBusy(false)
      }
    },
    [hostKeyPrompt, hosts, remotePathsByHost, loadRemoteDir, pushToast]
  )

  // 断开远程主机
  const handleDisconnect = useCallback(
    async (hostId: string) => {
      setHostActionBusy(true)
      try {
        const res = await requestWorker('connection.disconnect', { hostId })
        setHostStates(res.hostStates)
        if (selectedHostIdRef.current === hostId) {
          setRemoteEntries([])
          setRemotePath('')
          setRemoteNotice(null)
          setRemoteError(null)
        }
        pushToast(getMessages(localeRef.current).toasts.disconnected, 'info')
      } catch (err) {
        pushToast(getMessages(localeRef.current).toasts.disconnectFailed(getErrorMessage(err)), 'error')
      } finally {
        setHostActionBusy(false)
      }
    },
    [pushToast]
  )

  // 切换主机下拉框
  const handleSelectHostChange = (nextHostId: string) => {
    const id = nextHostId || null
    setSelectedHostId(id)
    selectedHostIdRef.current = id
    setRemoteNotice(null)
    setRemoteError(null)
    if (!id) {
      setRemotePath('')
      setRemoteEntries([])
      return
    }
    if (hostStates[id]?.state === 'connected') {
      const saved = remotePathsByHost[id] || hosts.find((h) => h.id === id)?.defaultRemotePath
      void loadRemoteDir(id, saved, true)
    } else {
      remoteListSeqRef.current += 1
      setRemoteLoading(false)
      setRemotePath('')
      setRemoteEntries([])
    }
  }

  // 主机管理 CRUD
  const handleRefreshHosts = async () => {
    setHostActionBusy(true)
    try {
      const res = await requestWorker('hosts.list', { refresh: true })
      setHosts(res.hosts)
      setHostStates(res.hostStates)
      pushToast(getMessages(localeRef.current).toasts.hostsRefreshed, 'success')
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.hostsRefreshFailed(getErrorMessage(err)), 'error')
    } finally {
      setHostActionBusy(false)
    }
  }

  const handleSaveHost = async (input: SaveHostInput) => {
    const res = await requestWorker('hosts.save', input)
    setHosts(res.hosts)
    // 仅当当前未连接任何主机时自动选中新保存的主机，避免打断当前已连接会话
    if (!selectedHostId || hostStates[selectedHostId]?.state !== 'connected') {
      handleSelectHostChange(res.host.id)
    }
    pushToast(getMessages(localeRef.current).toasts.hostSaved(res.host.name), 'success')
  }

  const handleDeleteHost = async (hostId: string) => {
    const res = await requestWorker('hosts.delete', { hostId })
    setHosts(res.hosts)
    if (selectedHostId === hostId) {
      const next = res.hosts[0]?.id ?? ''
      handleSelectHostChange(next)
    }
    pushToast(getMessages(localeRef.current).toasts.hostDeleted, 'info')
  }

  // 书签操作
  const handleAddBookmark = async (side: Side, targetPath: string) => {
    const hostId = side === 'local' ? 'local' : selectedHostId
    if (!hostId || !targetPath) return
    try {
      const res = await requestWorker('bookmarks.add', {
        hostId,
        label: defaultBookmarkLabel(targetPath),
        path: targetPath
      })
      setBookmarks(res.bookmarks)
      pushToast(getMessages(localeRef.current).toasts.bookmarkAdded(defaultBookmarkLabel(targetPath)), 'success')
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.bookmarkAddFailed(getErrorMessage(err)), 'error')
    }
  }

  const handleRemoveBookmark = async (id: string) => {
    try {
      const res = await requestWorker('bookmarks.remove', { id })
      setBookmarks(res.bookmarks)
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.bookmarkRemoveFailed(getErrorMessage(err)), 'error')
    }
  }

  // 发起传输（含冲突检测）
  const handleStartTransfer = async (side: Side, entries: FileEntry[]) => {
    const curMsg = getMessages(localeRef.current)
    if (entries.length === 0) return
    if (!selectedHostId || !isRemoteConnected || !selectedHost) {
      pushToast(curMsg.errors.hostNotConnected, 'warning')
      return
    }
    const direction: TransferDirection = side === 'local' ? 'upload' : 'download'
    const targetDir = direction === 'upload' ? remotePath : localPath
    if (!targetDir) {
      pushToast(curMsg.toasts.targetDirNotReady, 'warning')
      return
    }
    const sourcePaths = entries.map((e) => e.path)

    try {
      const check = await requestWorker('transfer.checkConflicts', {
        direction,
        hostId: selectedHostId,
        sourcePaths,
        targetDir
      })
      if (check.conflicts.length > 0) {
        setPendingConflict({
          direction,
          hostId: selectedHostId,
          hostName: selectedHost.name,
          sourcePaths,
          targetDir,
          conflicts: check.conflicts
        })
        return
      }
      const res = await requestWorker('transfer.enqueue', {
        direction,
        hostId: selectedHostId,
        sourcePaths,
        targetDir
      })
      applyTransferSnapshot(res.snapshot, false)
      pushToast(getMessages(localeRef.current).toasts.enqueuedTransfer(direction, entries.length), 'success')
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.enqueueTransferFailed(getErrorMessage(err)), 'error')
    }
  }

  const handleResolveConflict = async (resolution: ConflictResolution) => {
    if (!pendingConflict) return
    setConflictBusy(true)
    try {
      const res = await requestWorker('transfer.enqueue', {
        direction: pendingConflict.direction,
        hostId: pendingConflict.hostId,
        sourcePaths: pendingConflict.sourcePaths,
        targetDir: pendingConflict.targetDir,
        conflictResolution: resolution
      })
      applyTransferSnapshot(res.snapshot, false)
      setPendingConflict(null)
      pushToast(getMessages(localeRef.current).toasts.transferSubmitted, 'success')
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.transferSubmitFailed(getErrorMessage(err)), 'error')
    } finally {
      setConflictBusy(false)
    }
  }

  // 传输队列控制
  const handleTransferAction = async (action: TransferActionType, id?: string) => {
    try {
      const res = await requestWorker('transfer.action', { action, id })
      applyTransferSnapshot(res.snapshot, false)
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.queueActionFailed(getErrorMessage(err)), 'error')
    }
  }

  // 文件操作：新建文件夹 / 新建文件 / 重命名 / 删除 / chmod
  const refreshSide = useCallback(
    (side: Side) => {
      if (side === 'local') {
        void loadLocalDir(localPathRef.current || localHome, false)
      } else if (selectedHostIdRef.current) {
        void loadRemoteDir(selectedHostIdRef.current, remotePathRef.current, false)
      }
    },
    [localHome, loadLocalDir, loadRemoteDir]
  )

  const handlePromptConfirm = async (value: string) => {
    if (!promptAction) return
    setModalBusy(true)
    try {
      const hostId = promptAction.side === 'remote' ? selectedHostId ?? undefined : undefined
      if (promptAction.kind === 'mkdir') {
        await requestWorker('fs.mkdir', {
          side: promptAction.side,
          hostId,
          parentPath: promptAction.parentPath,
          name: value
        })
        pushToast(getMessages(localeRef.current).toasts.folderCreated(value), 'success')
      } else if (promptAction.kind === 'createFile') {
        await requestWorker('fs.createFile', {
          side: promptAction.side,
          hostId,
          parentPath: promptAction.parentPath,
          name: value
        })
        pushToast(getMessages(localeRef.current).toasts.fileCreated(value), 'success')
      } else if (promptAction.kind === 'rename') {
        await requestWorker('fs.rename', {
          side: promptAction.side,
          hostId,
          oldPath: promptAction.entry.path,
          newName: value
        })
        pushToast(getMessages(localeRef.current).toasts.renamedTo(value), 'success')
      }
      const side = promptAction.side
      setPromptAction(null)
      refreshSide(side)
    } catch (err) {
      pushToast(getErrorMessage(err), 'error')
    } finally {
      setModalBusy(false)
    }
  }

  const handleDeleteConfirm = async () => {
    if (!deleteAction) return
    const reqId = ++deleteReqIdRef.current
    const actionSnapshot = deleteAction
    const hostId = actionSnapshot.side === 'remote' ? selectedHostId ?? undefined : undefined
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      const res = await requestWorker(
        'fs.delete',
        {
          side: actionSnapshot.side,
          hostId,
          paths: actionSnapshot.entries.map((e) => e.path)
        },
        { timeoutMs: 25_000 }
      )
      if (deleteReqIdRef.current === reqId) {
        setDeleteAction(null)
        setDeleteError(null)
      }
      pushToast(getMessages(localeRef.current).toasts.deletedItems(res.deletedCount), 'info')
      refreshSide(actionSnapshot.side)
    } catch (err) {
      const errMsg = getErrorMessage(err)
      if (deleteReqIdRef.current === reqId) {
        setDeleteError(errMsg)
      }
      pushToast(getMessages(localeRef.current).toasts.deleteFailed(errMsg), 'error')
    } finally {
      if (deleteReqIdRef.current === reqId) {
        setDeleteBusy(false)
      }
    }
  }

  const handleChmodConfirm = async (mode: string) => {
    if (!chmodEntry || !selectedHostId) return
    setModalBusy(true)
    try {
      await requestWorker('fs.chmod', {
        hostId: selectedHostId,
        path: chmodEntry.path,
        mode
      })
      setChmodEntry(null)
      pushToast(getMessages(localeRef.current).toasts.chmodUpdated(mode), 'success')
      refreshSide('remote')
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.chmodFailed(getErrorMessage(err)), 'error')
    } finally {
      setModalBusy(false)
    }
  }

  // 快速编辑
  const handleQuickEdit = async (side: Side, entry: FileEntry) => {
    try {
      const file = await requestWorker('editor.open', {
        side,
        hostId: side === 'remote' ? selectedHostId ?? undefined : undefined,
        path: entry.path
      })
      setEditorFile(file)
    } catch (err) {
      pushToast(getErrorMessage(err), 'error')
    }
  }

  const handleSaveEditor = async (
    content: string,
    lineEnding: LineEnding,
    options: { expectedHash?: string; force?: boolean; recreate?: boolean }
  ): Promise<{ contentHash: string }> => {
    if (!editorFile) throw new Error(getMessages(localeRef.current).editor.sessionClosed)
    const res = await requestWorker('editor.save', {
      side: editorFile.side,
      hostId: editorFile.hostId,
      path: editorFile.path,
      content,
      lineEnding,
      expectedHash: options.expectedHash,
      force: options.force,
      recreate: options.recreate
    })
    refreshSide(editorFile.side)
    return { contentHash: res.contentHash }
  }

  const handleReloadEditor = async (): Promise<EditorFilePayload> => {
    if (!editorFile) throw new Error(getMessages(localeRef.current).editor.sessionClosed)
    const fresh = await requestWorker('editor.open', {
      side: editorFile.side,
      hostId: editorFile.hostId,
      path: editorFile.path
    })
    setEditorFile(fresh)
    return fresh
  }

  // 组件卸载时自动清理活跃的实时日志会话
  useEffect(() => {
    return () => {
      if (tailSessionIdRef.current) {
        void requestWorker('tail.stop', { sessionId: tailSessionIdRef.current }).catch(() => undefined)
        tailSessionIdRef.current = null
      }
    }
  }, [])

  // 实时追踪日志（启动新会话前自动停止旧会话防泄漏）
  const handleTailLog = async (side: Side, entry: FileEntry) => {
    try {
      if (tailSessionIdRef.current) {
        const oldId = tailSessionIdRef.current
        tailSessionIdRef.current = null
        void requestWorker('tail.stop', { sessionId: oldId }).catch(() => undefined)
      }
      const res = await requestWorker('tail.start', {
        side,
        hostId: side === 'remote' ? selectedHostId ?? undefined : undefined,
        path: entry.path
      })
      tailSessionIdRef.current = res.sessionId
      setTailModal({
        sessionId: res.sessionId,
        title: entry.name,
        path: entry.path,
        lines: res.initialLines,
        running: true
      })
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.tailStartFailed(getErrorMessage(err)), 'error')
    }
  }

  const handleStopTail = async () => {
    if (!tailModal || !tailModal.running) return
    tailSessionIdRef.current = null
    try {
      await requestWorker('tail.stop', { sessionId: tailModal.sessionId })
    } catch {
      // 忽略停止异常
    }
    setTailModal((prev) => (prev ? { ...prev, running: false } : null))
  }

  const handleCloseTail = async () => {
    if (tailModal?.running) {
      tailSessionIdRef.current = null
      try {
        await requestWorker('tail.stop', { sessionId: tailModal.sessionId })
      } catch {
        // 忽略
      }
    }
    setTailModal(null)
  }

  const handleCopyPath = async (targetPath: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(targetPath)
        pushToast(getMessages(localeRef.current).toasts.pathCopied, 'success')
      } else {
        pushToast(targetPath, 'info')
      }
    } catch {
      pushToast(getMessages(localeRef.current).toasts.pathFallback(targetPath), 'info')
    }
  }

  const handleToggleLanguage = async () => {
    const nextLocale: ResolvedLocale = locale === 'zh-CN' ? 'en' : 'zh-CN'
    setCurrentLocale(nextLocale)
    localeRef.current = nextLocale
    setLocale(nextLocale)
    try {
      const res = await requestWorker('settings.setLanguage', {
        language: nextLocale,
        hostLocale: getHostLocaleHint()
      })
      setSettings(res.settings)
      setCurrentLocale(res.locale)
      localeRef.current = res.locale
      setLocale(res.locale)
    } catch (err) {
      pushToast(getMessages(localeRef.current).toasts.languageSwitchFailed(getErrorMessage(err)), 'error')
    }
  }

  // 分组主机供顶部下拉框使用
  const groupedHosts = useMemo(() => {
    const groups: Record<HostSource, HostProfile[]> = {
      orca: [],
      'ssh-config': [],
      manual: []
    }
    for (const h of hosts) {
      groups[h.source].push(h)
    }
    return groups
  }, [hosts])

  const localBookmarks = useMemo(() => bookmarks.filter((b) => b.hostId === 'local'), [bookmarks])
  const remoteBookmarks = useMemo(
    () => (selectedHostId ? bookmarks.filter((b) => b.hostId === selectedHostId) : []),
    [bookmarks, selectedHostId]
  )

  const localWorkspacePath =
    workspaceHint?.path && !workspaceHint.isRemote ? workspaceHint.path : null
  const remoteWorkspacePath =
    workspaceHint?.path &&
    workspaceHint.isRemote &&
    (!workspaceHint.hostId || workspaceHint.hostId === selectedHostId)
      ? workspaceHint.path
      : null

  const activeSkipFingerprint =
    isRemoteConnected &&
    Boolean(selectedHostState?.ignoreHostKeyMismatch ?? selectedHost?.ignoreHostKeyMismatch)

  const activeTransferBadge = transfers.activeCount + transfers.queuedCount + transfers.errorCount

  const localPaneEl = (
    <FilePane
      side="local"
      title={msg.host.localLabel}
      path={localPath}
      entries={localEntries}
      loading={localLoading}
      notice={localNotice}
      error={localError}
      showHidden={showHidden}
      bookmarks={localBookmarks}
      workspacePath={localWorkspacePath}
      workspaceLabel={workspaceHint?.name}
      canTransfer={isRemoteConnected && Boolean(remotePath)}
      onNavigate={(p) => void loadLocalDir(p, false)}
      onGoHome={() => void loadLocalDir(localHome, false)}
      onRefresh={() => void loadLocalDir(localPath || localHome, false)}
      onToggleHidden={() => setShowHidden((v) => !v)}
      onDismissNotice={() => setLocalNotice(null)}
      onDismissError={() => setLocalError(null)}
      onAddBookmark={(p) => void handleAddBookmark('local', p)}
      onRemoveBookmark={(id) => void handleRemoveBookmark(id)}
      onTransferSelected={(items) => void handleStartTransfer('local', items)}
      onCreateFolder={() => localPath && setPromptAction({ kind: 'mkdir', side: 'local', parentPath: localPath })}
      onCreateFile={() => localPath && setPromptAction({ kind: 'createFile', side: 'local', parentPath: localPath })}
      onRename={(entry) => setPromptAction({ kind: 'rename', side: 'local', entry })}
      onDelete={(items) => {
        deleteReqIdRef.current += 1
        setDeleteError(null)
        setDeleteBusy(false)
        setDeleteAction({ side: 'local', entries: items })
      }}
      onQuickEdit={(entry) => void handleQuickEdit('local', entry)}
      onTailLog={(entry) => void handleTailLog('local', entry)}
      onCopyPath={(p) => void handleCopyPath(p)}
    />
  )

  const remotePaneEl = (
    <FilePane
      side="remote"
      title={selectedHost ? selectedHost.name : msg.tabs.remote}
      path={remotePath}
      entries={remoteEntries}
      loading={remoteLoading}
      disabled={!isRemoteConnected}
      disabledHint={
        isRemoteConnecting
          ? msg.host.connecting
          : selectedHost
            ? msg.browser.hostNotConnectedBanner(selectedHost.name)
            : msg.browser.notConnectedHint
      }
      notice={remoteNotice}
      error={remoteError}
      showHidden={showHidden}
      bookmarks={remoteBookmarks}
      workspacePath={remoteWorkspacePath}
      workspaceLabel={workspaceHint?.name}
      canTransfer={isRemoteConnected && Boolean(localPath)}
      onNavigate={(p) => selectedHostId && void loadRemoteDir(selectedHostId, p, false)}
      onGoHome={() => selectedHostId && void loadRemoteDir(selectedHostId, undefined, true)}
      onRefresh={() => selectedHostId && void loadRemoteDir(selectedHostId, remotePath || undefined, false)}
      onToggleHidden={() => setShowHidden((v) => !v)}
      onDismissNotice={() => setRemoteNotice(null)}
      onDismissError={() => setRemoteError(null)}
      onAddBookmark={(p) => void handleAddBookmark('remote', p)}
      onRemoveBookmark={(id) => void handleRemoveBookmark(id)}
      onTransferSelected={(items) => void handleStartTransfer('remote', items)}
      onCreateFolder={() => remotePath && setPromptAction({ kind: 'mkdir', side: 'remote', parentPath: remotePath })}
      onCreateFile={() => remotePath && setPromptAction({ kind: 'createFile', side: 'remote', parentPath: remotePath })}
      onRename={(entry) => setPromptAction({ kind: 'rename', side: 'remote', entry })}
      onDelete={(items) => {
        deleteReqIdRef.current += 1
        setDeleteError(null)
        setDeleteBusy(false)
        setDeleteAction({ side: 'remote', entries: items })
      }}
      onChmod={(entry) => setChmodEntry(entry)}
      onQuickEdit={(entry) => void handleQuickEdit('remote', entry)}
      onTailLog={(entry) => void handleTailLog('remote', entry)}
      onCopyPath={(p) => void handleCopyPath(p)}
    />
  )

  const connState = selectedHostState?.state ?? 'disconnected'
  const connStatusLabel =
    connState === 'connected'
      ? msg.host.connected
      : connState === 'connecting'
        ? msg.host.connecting
        : msg.host.disconnected
  const nextToggleLocale: ResolvedLocale = locale === 'zh-CN' ? 'en' : 'zh-CN'

  return (
    <LocaleContext.Provider value={locale}>
      <div class="app-shell" ref={shellRef}>
        {/* 顶部工具栏 */}
        <header class="top-toolbar">
          <div class="toolbar-group">
            <select
              class="select host-select"
              value={selectedHostId ?? ''}
              onChange={(e) => handleSelectHostChange(e.currentTarget.value)}
              title={msg.host.selectHost}
            >
              <option value="">{msg.host.selectHost}</option>
              {groupedHosts.orca.length > 0 && (
                <optgroup label={msg.host.sourceOrca}>
                  {groupedHosts.orca.map((h) => (
                    <option key={h.id} value={h.id}>
                      {hostStates[h.id]?.state === 'connected' ? '● ' : ''}
                      {h.name} ({h.hostname})
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedHosts['ssh-config'].length > 0 && (
                <optgroup label={msg.host.sourceSshConfig}>
                  {groupedHosts['ssh-config'].map((h) => (
                    <option key={h.id} value={h.id}>
                      {hostStates[h.id]?.state === 'connected' ? '● ' : ''}
                      {h.name} ({h.hostname})
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedHosts.manual.length > 0 && (
                <optgroup label={msg.host.sourceManual}>
                  {groupedHosts.manual.map((h) => (
                    <option key={h.id} value={h.id}>
                      {hostStates[h.id]?.state === 'connected' ? '● ' : ''}
                      {h.name} ({h.hostname})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            {isRemoteConnected ? (
              <button
                type="button"
                class="btn"
                disabled={hostActionBusy || !selectedHostId}
                onClick={() => selectedHostId && void handleDisconnect(selectedHostId)}
              >
                {msg.host.disconnect}
              </button>
            ) : (
              <button
                type="button"
                class="btn btn-primary"
                disabled={hostActionBusy || !selectedHostId || isRemoteConnecting}
                onClick={() => selectedHostId && void handleConnect(selectedHostId)}
              >
                {isRemoteConnecting ? msg.host.connecting : msg.host.connect}
              </button>
            )}

            <span class="status-pill" title={selectedHostState?.error || connStatusLabel}>
              <span class={`status-dot ${connState}`} />
              {connStatusLabel}
            </span>

            {activeSkipFingerprint && (
              <span
                class="badge-warning-strong"
                title={msg.host.ignoreHostKeyHint}
              >
                ⚠ {msg.host.skippedFingerprintBadge}
              </span>
            )}
          </div>

          <div class="toolbar-spacer" />

          <div class="toolbar-group">
            <button type="button" class="btn" onClick={() => setHostManagerOpen(true)}>
              {msg.host.manageHosts}
            </button>

            <button
              type="button"
              class={`btn ${effectiveLayout === 'split' ? 'btn-active' : ''}`}
              disabled={isNarrow}
              title={
                isNarrow
                  ? msg.layout.narrowAutoTabs(NARROW_BREAKPOINT)
                  : layoutPref === 'split'
                    ? msg.layout.switchToTabs
                    : msg.layout.switchToSplit
              }
              onClick={() => {
                hasExplicitLayoutRef.current = true
                setLayoutPref((prev) => (prev === 'split' ? 'tabs' : 'split'))
              }}
            >
              {effectiveLayout === 'split' ? msg.layout.split : msg.layout.tabs}
            </button>

            <button
              type="button"
              class="btn"
              title={msg.language.switchTooltip(nextToggleLocale)}
              onClick={() => void handleToggleLanguage()}
            >
              {msg.language.shortLabel}
            </button>
          </div>
        </header>

        {/* 标签页视图导航栏 */}
        {effectiveLayout === 'tabs' && (
          <nav class="tab-bar">
            <button
              type="button"
              class={`tab-btn ${activeTab === 'local' ? 'active' : ''}`}
              onClick={() => setActiveTab('local')}
            >
              {msg.tabs.local}
            </button>
            <button
              type="button"
              class={`tab-btn ${activeTab === 'remote' ? 'active' : ''}`}
              onClick={() => setActiveTab('remote')}
            >
              {msg.tabs.remote}
            </button>
            <button
              type="button"
              class={`tab-btn ${activeTab === 'transfers' ? 'active' : ''}`}
              onClick={() => setActiveTab('transfers')}
            >
              {msg.tabs.transfers}
              {activeTransferBadge > 0 && (
                <span class={`tab-badge ${transfers.errorCount > 0 ? 'error' : ''}`}>
                  {activeTransferBadge}
                </span>
              )}
            </button>
          </nav>
        )}

        {/* 主工作区 */}
        <main class="workspace-area">
          {effectiveLayout === 'split' ? (
            <>
              <div class="split-view" ref={splitViewRef}>
                <div class="split-pane-wrap" style={{ flex: `0 0 ${splitRatio * 100}%` }}>
                  {localPaneEl}
                </div>
                <div
                  class={`split-resizer ${draggingSplit ? 'dragging' : ''}`}
                  onMouseDown={handleStartSplitDrag}
                  title={msg.layout.dragResizeTooltip}
                />
                <div class="split-pane-wrap" style={{ flex: '1 1 0%' }}>
                  {remotePaneEl}
                </div>
              </div>

              <TransferStrip
                snapshot={transfers}
                expanded={transferDrawerExpanded}
                onToggle={() => setTransferDrawerExpanded((v) => !v)}
                onAction={(action, id) => void handleTransferAction(action, id)}
              />
            </>
          ) : (
            <div class="tab-view">
              {activeTab === 'local' && localPaneEl}
              {activeTab === 'remote' && remotePaneEl}
              {activeTab === 'transfers' && (
                <TransferPanel
                  snapshot={transfers}
                  onAction={(action, id) => void handleTransferAction(action, id)}
                />
              )}
            </div>
          )}
        </main>

        {/* 弹窗：主机管理 */}
        {hostManagerOpen && (
          <HostManagerModal
            hosts={hosts}
            hostStates={hostStates}
            activeHostId={selectedHostId}
            busy={hostActionBusy}
            onSave={handleSaveHost}
            onDelete={handleDeleteHost}
            onConnect={(hostId) => void handleConnect(hostId)}
            onDisconnect={(hostId) => void handleDisconnect(hostId)}
            onRefresh={() => void handleRefreshHosts()}
            onClose={() => setHostManagerOpen(false)}
          />
        )}

        {/* 弹窗：主机指纹确认 */}
        {hostKeyPrompt && (
          <HostKeyModal
            prompt={hostKeyPrompt}
            busy={hostKeyBusy}
            onConfirm={(mode) => void handleConfirmHostKey(mode)}
            onCancel={() => setHostKeyPrompt(null)}
          />
        )}

        {/* 弹窗：SSH 密码验证 */}
        {passwordPrompt && (
          <PasswordPromptModal
            hostName={passwordPrompt.hostName}
            targetLabel={passwordPrompt.targetLabel}
            errorHint={passwordPrompt.errorHint}
            busy={hostActionBusy}
            onConfirm={(password, remember) =>
              void handleConnect(passwordPrompt.hostId, { password, rememberPassword: remember })
            }
            onCancel={() => setPasswordPrompt(null)}
          />
        )}

        {/* 弹窗：传输文件冲突 */}
        {pendingConflict && (
          <ConflictModal
            direction={pendingConflict.direction}
            hostName={pendingConflict.hostName}
            conflicts={pendingConflict.conflicts}
            busy={conflictBusy}
            onResolve={(resolution) => void handleResolveConflict(resolution)}
            onCancel={() => setPendingConflict(null)}
          />
        )}

        {/* 弹窗：快速编辑器 */}
        {editorFile && (
          <QuickEditorModal
            file={editorFile}
            onSave={handleSaveEditor}
            onReload={handleReloadEditor}
            onClose={() => setEditorFile(null)}
          />
        )}

        {/* 弹窗：实时日志追踪 */}
        {tailModal && (
          <LogTailModal
            title={tailModal.title}
            path={tailModal.path}
            lines={tailModal.lines}
            running={tailModal.running}
            endedReason={tailModal.endedReason}
            onClear={() => setTailModal((prev) => (prev ? { ...prev, lines: [] } : null))}
            onStop={() => void handleStopTail()}
            onClose={() => void handleCloseTail()}
          />
        )}

        {/* 弹窗：新建文件夹 / 新建文件 / 重命名 */}
        {promptAction && (
          <PromptInputModal
            title={
              promptAction.kind === 'mkdir'
                ? msg.browser.newFolder
                : promptAction.kind === 'createFile'
                  ? msg.browser.newFile
                  : msg.browser.rename
            }
            label={
              promptAction.kind === 'mkdir'
                ? msg.browser.folderNameLabel
                : promptAction.kind === 'createFile'
                  ? msg.browser.fileNameLabel
                  : msg.browser.newNameLabel
            }
            initialValue={promptAction.kind === 'rename' ? promptAction.entry.name : ''}
            placeholder={promptAction.kind === 'mkdir' ? 'new-folder' : 'example.txt'}
            busy={modalBusy}
            onConfirm={(value) => void handlePromptConfirm(value)}
            onCancel={() => setPromptAction(null)}
          />
        )}

        {/* 弹窗：删除确认 */}
        {deleteAction && (
          <DeleteConfirmModal
            sideLabel={deleteAction.side === 'local' ? msg.host.localLabel : selectedHost?.name ?? msg.tabs.remote}
            entries={deleteAction.entries}
            busy={deleteBusy}
            error={deleteError}
            onConfirm={() => void handleDeleteConfirm()}
            onCancel={() => {
              deleteReqIdRef.current += 1
              setDeleteAction(null)
              setDeleteError(null)
              setDeleteBusy(false)
            }}
          />
        )}

        {/* 弹窗：修改权限 */}
        {chmodEntry && (
          <ChmodModal
            entry={chmodEntry}
            busy={modalBusy}
            onConfirm={(mode) => void handleChmodConfirm(mode)}
            onCancel={() => setChmodEntry(null)}
          />
        )}

        {/* 轻量 Toast 通知栈 */}
        {toasts.length > 0 && (
          <div class="toast-stack" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} class={`toast-item ${t.tone}`}>
                <span>{t.text}</span>
                <button
                  type="button"
                  class="btn btn-ghost btn-icon"
                  style={{ width: '20px', height: '20px', fontSize: '11px' }}
                  onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </LocaleContext.Provider>
  )
}

const root = document.getElementById('app')
if (root) {
  render(<App />, root)
}
