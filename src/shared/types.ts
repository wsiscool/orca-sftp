export type Side = 'local' | 'remote'
export type LayoutMode = 'tabs' | 'split'
export type LanguageSetting = 'auto' | 'zh-CN' | 'en'
export type ResolvedLocale = 'zh-CN' | 'en'
export type HostSource = 'orca' | 'ssh-config' | 'manual'
export type HostAuthType = 'agent' | 'key' | 'password'
export type HostConnectionState = 'disconnected' | 'connecting' | 'connected'

export interface HostProfile {
  id: string
  name: string
  hostname: string
  port: number
  username: string
  source: HostSource
  authType: HostAuthType
  identityFile?: string
  proxyJump?: string
  strictHostKeyChecking?: string
  userKnownHostsFile?: string
  hostKeyAlias?: string
  /** 单连接级现场同 IP 换机模式：开启后跳过 known_hosts 指纹冲突拦截，且不写入 known_hosts */
  ignoreHostKeyMismatch?: boolean
  hasSecret?: boolean
  defaultRemotePath?: string
}

export interface SaveHostInput {
  id?: string
  name: string
  hostname: string
  port: number
  username: string
  authType: HostAuthType
  identityFile?: string
  proxyJump?: string
  password?: string
  passphrase?: string
  clearSecret?: boolean
  ignoreHostKeyMismatch?: boolean
  defaultRemotePath?: string
}

export interface HostStatusSnapshot {
  hostId: string
  hostName: string
  state: HostConnectionState
  ignoreHostKeyMismatch?: boolean
  error?: string
}

export interface HostKeyPrompt {
  kind: 'unknown' | 'mismatch'
  hostId: string
  hostName: string
  hostname: string
  port: number
  algorithm: string
  fingerprint: string
  previousFingerprint?: string
  publicKeyBase64: string
  knownHostsPath: string
  hostKeyTarget: string
}

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  isSymlink?: boolean
  size: number
  mtimeMs: number
  mode?: number
}

export interface ListDirResult {
  path: string
  entries: FileEntry[]
  fallbackFrom?: string
  notice?: string
}

export interface BookmarkEntry {
  id: string
  hostId: string // 'local' 或具体主机 id
  label: string
  path: string
}

export interface WorkspaceHint {
  name?: string
  path?: string
  hostId?: string
  isRemote?: boolean
}

export interface PluginUserSettings {
  language: LanguageSetting
  defaultLayout: LayoutMode
  maxConcurrentTransfers: number
  showHiddenFiles: boolean
  notifyOnQueueComplete: boolean
  maxEditableFileKB: number
}

export const DEFAULT_PLUGIN_SETTINGS: PluginUserSettings = {
  language: 'auto',
  defaultLayout: 'split',
  maxConcurrentTransfers: 2,
  showHiddenFiles: true,
  notifyOnQueueComplete: true,
  maxEditableFileKB: 1024
}

export interface PersistedSessionState {
  layoutMode?: LayoutMode
  lastHostId: string | null
  lastLocalPath: string | null
  remotePathsByHost: Record<string, string>
  activeTab: 'local' | 'remote' | 'transfers'
  splitRatio?: number
}

export type TransferDirection = 'upload' | 'download'
export type TransferStatus = 'queued' | 'active' | 'paused' | 'completed' | 'skipped' | 'error' | 'cancelled'
export type TransferPhase = 'transferring' | 'verifying'
export type ConflictResolution = 'backup-overwrite' | 'overwrite' | 'rename' | 'skip'

export interface TransferConflict {
  sourcePath: string
  sourceName: string
  sourceSize: number
  targetPath: string
  targetSize: number
  targetMtimeMs: number
  suggestedName: string
}

export interface TransferItemSnapshot {
  id: string
  direction: TransferDirection
  hostId: string
  hostName: string
  sourcePath: string
  targetPath: string
  fileName: string
  totalBytes: number
  transferredBytes: number
  percent: number
  speedBps: number
  etaSeconds: number | null
  status: TransferStatus
  phase?: TransferPhase
  verifiedBytes?: number
  verifyTotalBytes?: number
  error?: string
  createdAt: number
}

export interface TransferSnapshot {
  items: TransferItemSnapshot[]
  activeCount: number
  queuedCount: number
  pausedCount: number
  errorCount: number
  completedCount: number
  skippedCount: number
  maxConcurrent: number
}

export type LineEnding = 'lf' | 'crlf'

export interface EditorFilePayload {
  side: Side
  hostId?: string
  path: string
  name: string
  content: string
  size: number
  lineEnding: LineEnding
  contentHash: string
}

export interface TailChunkEvent {
  sessionId: string
  lines: string[]
}

export interface TailEndedEvent {
  sessionId: string
  reason?: string
}
