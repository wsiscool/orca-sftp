import type {
  BookmarkEntry,
  ConflictResolution,
  EditorFilePayload,
  HostKeyPrompt,
  HostProfile,
  HostStatusSnapshot,
  LanguageSetting,
  LineEnding,
  ListDirResult,
  PersistedSessionState,
  PluginUserSettings,
  ResolvedLocale,
  SaveHostInput,
  Side,
  TransferConflict,
  TransferDirection,
  TransferSnapshot,
  WorkspaceHint
} from './shared/types.ts'

export {}

declare module 'orca' {
  interface PluginRequests {
    'app.bootstrap': {
      input?: { locale?: string }
      output: {
        locale: ResolvedLocale
        localHome: string
        settings: PluginUserSettings
        hosts: HostProfile[]
        hostStates: Record<string, HostStatusSnapshot>
        transfers: TransferSnapshot
        bookmarks: BookmarkEntry[]
        workspaceHint: WorkspaceHint | null
        session: PersistedSessionState
      }
    }
    'settings.setLanguage': {
      input: { language: LanguageSetting; hostLocale?: string }
      output: { settings: PluginUserSettings; locale: ResolvedLocale }
    }
    'session.save': {
      input: Partial<PersistedSessionState>
      output: { session: PersistedSessionState }
    }
    'hosts.list': {
      input?: { refresh?: boolean }
      output: { hosts: HostProfile[]; hostStates: Record<string, HostStatusSnapshot> }
    }
    'hosts.save': {
      input: SaveHostInput
      output: { host: HostProfile; hosts: HostProfile[] }
    }
    'hosts.delete': {
      input: { hostId: string }
      output: { hosts: HostProfile[] }
    }
    'connection.connect': {
      input: { hostId: string; password?: string; passphrase?: string; rememberPassword?: boolean }
      output:
        | { ok: true; hostState: HostStatusSnapshot; homePath: string }
        | { ok: false; hostKeyPrompt: HostKeyPrompt }
    }
    'connection.confirmHostKey': {
      input: {
        hostId: string
        mode: 'trust' | 'replace'
        prompt: HostKeyPrompt
        password?: string
        passphrase?: string
        rememberPassword?: boolean
      }
      output: { ok: true; hostState: HostStatusSnapshot; homePath: string }
    }
    'connection.disconnect': {
      input: { hostId: string }
      output: { hostStates: Record<string, HostStatusSnapshot> }
    }
    'fs.list': {
      input: { side: Side; hostId?: string; path?: string; fallbackToHome?: boolean }
      output: ListDirResult
    }
    'fs.mkdir': {
      input: { side: Side; hostId?: string; parentPath: string; name: string }
      output: { path: string }
    }
    'fs.createFile': {
      input: { side: Side; hostId?: string; parentPath: string; name: string }
      output: { path: string }
    }
    'fs.rename': {
      input: { side: Side; hostId?: string; oldPath: string; newName: string }
      output: { path: string }
    }
    'fs.delete': {
      input: { side: Side; hostId?: string; paths: string[] }
      output: { deletedCount: number }
    }
    'fs.chmod': {
      input: { hostId: string; path: string; mode: string }
      output: { ok: true }
    }
    'bookmarks.add': {
      input: { hostId: string; label: string; path: string }
      output: { bookmarks: BookmarkEntry[] }
    }
    'bookmarks.remove': {
      input: { id: string }
      output: { bookmarks: BookmarkEntry[] }
    }
    'transfer.checkConflicts': {
      input: {
        direction: TransferDirection
        hostId: string
        sourcePaths: string[]
        targetDir: string
      }
      output: { conflicts: TransferConflict[] }
    }
    'transfer.enqueue': {
      input: {
        direction: TransferDirection
        hostId: string
        sourcePaths: string[]
        targetDir: string
        conflictResolution?: ConflictResolution
      }
      output: { snapshot: TransferSnapshot }
    }
    'transfer.action': {
      input: {
        action: 'pause' | 'resume' | 'cancel' | 'retry' | 'pauseAll' | 'resumeAll' | 'clearCompleted'
        id?: string
      }
      output: { snapshot: TransferSnapshot }
    }
    'editor.open': {
      input: { side: Side; hostId?: string; path: string }
      output: EditorFilePayload
    }
    'editor.save': {
      input: {
        side: Side
        hostId?: string
        path: string
        content: string
        lineEnding: LineEnding
        expectedHash?: string
        force?: boolean
        recreate?: boolean
      }
      output: { ok: true; size: number; contentHash: string }
    }
    'tail.start': {
      input: { side: Side; hostId?: string; path: string }
      output: { sessionId: string; initialLines: string[] }
    }
    'tail.stop': {
      input: { sessionId: string }
      output: { ok: true }
    }
  }
}
