declare module 'orca' {
  export interface PluginRequests {}
  export interface PluginPanelEvents {}

  export type PluginRequestInput<K extends keyof PluginRequests> =
    PluginRequests[K] extends { input: infer I }
      ? I
      : PluginRequests[K] extends { input?: infer I }
        ? I | undefined
        : undefined

  export type PluginRequestOutput<K extends keyof PluginRequests> =
    PluginRequests[K] extends { output: infer O } ? O : void

  export type PluginRequestArgs<K extends keyof PluginRequests> =
    PluginRequests[K] extends { input: infer I }
      ? [input: I, options?: { timeoutMs?: number }]
      : PluginRequests[K] extends { input?: infer I }
        ? [input?: I, options?: { timeoutMs?: number }]
        : [input?: undefined, options?: { timeoutMs?: number }]
}

declare module 'orca/worker' {
  import type { PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca'

  export type Disposable = { dispose(): void }

  export interface OrcaStatusBarUpdate {
    id: string
    text?: string
    tooltip?: string
    icon?: string
    tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
    visible?: boolean
  }

  export interface OrcaNotificationInput {
    title: string
    body?: string
  }

  export interface OrcaWorkspaceContext {
    workspaceId?: string
    branch: string
    displayName: string
    terminals: { id: string; title?: string }[]
  }

  export interface OrcaWorkspaceListItem {
    id: string
    kind: 'worktree' | 'folder'
    name: string
    project?: string | null
    projectId?: string | null
    path: string
    branch: string | null
    hostId: string | null
  }

  export interface OrcaHostApi {
    call(method: 'statusBar.update', params: OrcaStatusBarUpdate): Promise<{ ok: true }>
    call(method: 'notifications.show', params: OrcaNotificationInput): Promise<{ delivered: boolean }>
    call(method: 'workspace.readContext'): Promise<OrcaWorkspaceContext | null>
    call(method: 'workspace.list'): Promise<{ workspaces: OrcaWorkspaceListItem[]; truncated: boolean }>
    call(method: 'editor.open', params: { workspaceId: string; path: string }): Promise<{ opened: true }>
    call(method: 'workspace.open', params: { workspaceId: string }): Promise<{ opened: true }>
    call(method: string, params?: unknown): Promise<unknown>
  }

  export interface OrcaWorkerApi {
    readonly host: OrcaHostApi
    log(message: string): void
    storage: {
      get<T = unknown>(key: string): Promise<T | null>
      set(key: string, value: unknown): Promise<void>
      delete(key: string): Promise<void>
      keys(): Promise<string[]>
    }
    secrets: {
      get(key: string): Promise<string | null>
      set(key: string, value: string): Promise<void>
      delete(key: string): Promise<void>
    }
    settings: {
      get(): Promise<Record<string, unknown>>
      get<T = unknown>(key: string): Promise<T | undefined>
      set(key: string, value: unknown): Promise<void>
      onDidChange(listener: (change: { key: string }) => void): Disposable
    }
    commands: {
      register(id: string, handler: (args: unknown) => unknown | Promise<unknown>): Disposable
    }
    events: {
      on(eventName: string, listener: (payload: unknown) => void | Promise<void>): Disposable
    }
    panels: {
      handle<K extends keyof PluginRequests>(
        name: K,
        handler: (
          input: PluginRequestInput<K>,
          context?: { panel?: { id: string; surface: 'panel' | 'editor'; contributionId: string } }
        ) => Promise<PluginRequestOutput<K>> | PluginRequestOutput<K>
      ): Disposable
      post(event: string, payload?: unknown, options?: { panel?: string }): void
    }
  }
}

interface OrcaPanelGlobal {
  readonly locale?: string
  plugin: {
    request<K extends keyof import('orca').PluginRequests>(
      name: K,
      ...args: import('orca').PluginRequestArgs<K>
    ): Promise<import('orca').PluginRequestOutput<K>>
    on(event: string, handler: (payload: unknown) => void): { dispose(): void }
  }
  on?(event: string, handler: (payload: unknown) => void): { dispose(): void }
  readonly document?: {
    get?(): Promise<unknown>
  }
}

declare const orca: OrcaPanelGlobal
