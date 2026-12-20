import { useEffect, useMemo, useState } from 'preact/hooks'
import type {
  HostAuthType,
  HostProfile,
  HostSource,
  HostStatusSnapshot,
  SaveHostInput
} from '../../shared/types.ts'
import { useMessages } from '../i18n.tsx'

export interface HostManagerModalProps {
  hosts: HostProfile[]
  hostStates: Record<string, HostStatusSnapshot>
  activeHostId: string | null
  busy?: boolean
  onSave: (input: SaveHostInput) => Promise<void>
  onDelete: (hostId: string) => Promise<void>
  onConnect: (hostId: string) => void
  onDisconnect: (hostId: string) => void
  onRefresh: () => void
  onClose: () => void
}

interface HostFormState {
  id?: string
  name: string
  hostname: string
  port: string
  username: string
  authType: HostAuthType
  identityFile: string
  proxyJump: string
  password: string
  passphrase: string
  clearSecret: boolean
  ignoreHostKeyMismatch: boolean
  defaultRemotePath: string
  hasSecret: boolean
}

function createEmptyForm(): HostFormState {
  return {
    id: undefined,
    name: '',
    hostname: '',
    port: '22',
    username: 'root',
    authType: 'agent',
    identityFile: '',
    proxyJump: '',
    password: '',
    passphrase: '',
    clearSecret: false,
    ignoreHostKeyMismatch: false,
    defaultRemotePath: '',
    hasSecret: false
  }
}

function formFromHost(host: HostProfile): HostFormState {
  return {
    id: host.id,
    name: host.name,
    hostname: host.hostname,
    port: String(host.port || 22),
    username: host.username,
    authType: host.authType,
    identityFile: host.identityFile ?? '',
    proxyJump: host.proxyJump ?? '',
    password: '',
    passphrase: '',
    clearSecret: false,
    ignoreHostKeyMismatch: Boolean(host.ignoreHostKeyMismatch),
    defaultRemotePath: host.defaultRemotePath ?? '',
    hasSecret: Boolean(host.hasSecret)
  }
}

export function HostManagerModal({
  hosts,
  hostStates,
  activeHostId,
  busy = false,
  onSave,
  onDelete,
  onConnect,
  onDisconnect,
  onRefresh,
  onClose
}: HostManagerModalProps) {
  const msg = useMessages()
  const groupOrder: Array<{ source: HostSource; title: string }> = [
    { source: 'orca', title: msg.host.sourceOrca },
    { source: 'ssh-config', title: msg.host.sourceSshConfig },
    { source: 'manual', title: msg.host.sourceManual }
  ]
  const [selectedId, setSelectedId] = useState<string | null>(activeHostId)
  const [mode, setMode] = useState<'create' | 'edit' | 'view'>('create')
  const [form, setForm] = useState<HostFormState>(() => createEmptyForm())
  const [saving, setSaving] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const selectedHost = useMemo(
    () => (selectedId ? hosts.find((h) => h.id === selectedId) ?? null : null),
    [hosts, selectedId]
  )

  useEffect(() => {
    if (!selectedHost) {
      if (mode !== 'create') {
        setMode('create')
        setForm(createEmptyForm())
      }
      return
    }
    if (selectedHost.source === 'manual') {
      setMode('edit')
      setForm(formFromHost(selectedHost))
    } else {
      setMode('view')
    }
    setError(null)
    setConfirmDeleteId(null)
    setShowPassword(false)
    setShowPassphrase(false)
  }, [selectedHost?.id])

  useEffect(() => {
    if (selectedHost && selectedHost.source === 'manual') {
      setForm((prev) =>
        prev.id === selectedHost.id && prev.hasSecret !== Boolean(selectedHost.hasSecret)
          ? { ...prev, hasSecret: Boolean(selectedHost.hasSecret) }
          : prev
      )
    }
  }, [selectedHost?.id, selectedHost?.hasSecret])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !busy) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, saving, busy])

  const groupedHosts = useMemo(() => {
    const map: Record<HostSource, HostProfile[]> = {
      orca: [],
      'ssh-config': [],
      manual: []
    }
    for (const h of hosts) {
      map[h.source].push(h)
    }
    return map
  }, [hosts])

  const startCreate = () => {
    setSelectedId(null)
    setMode('create')
    setForm(createEmptyForm())
    setError(null)
    setConfirmDeleteId(null)
    setShowPassword(false)
    setShowPassphrase(false)
  }

  const handleSelectHost = (host: HostProfile) => {
    setSelectedId(host.id)
    setError(null)
    setConfirmDeleteId(null)
    if (host.source === 'manual') {
      setMode('edit')
      setForm(formFromHost(host))
    } else {
      setMode('view')
    }
  }

  const handleSubmit = async (e: Event) => {
    e.preventDefault()
    if (saving || busy) return
    const name = form.name.trim()
    const hostname = form.hostname.trim()
    const username = form.username.trim()
    const portNum = Number.parseInt(form.port.trim() || '22', 10)

    if (!name) {
      setError(msg.host.errNameRequired)
      return
    }
    if (!hostname) {
      setError(msg.host.errHostnameRequired)
      return
    }
    if (!username) {
      setError(msg.host.errUsernameRequired)
      return
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setError(msg.host.errInvalidPort)
      return
    }

    const payload: SaveHostInput = {
      id: mode === 'edit' ? form.id : undefined,
      name,
      hostname,
      port: portNum,
      username,
      authType: form.authType,
      identityFile: form.authType === 'key' ? form.identityFile.trim() || undefined : undefined,
      proxyJump: form.proxyJump.trim() || undefined,
      password: form.authType === 'password' && form.password ? form.password : undefined,
      passphrase: form.authType === 'key' && form.passphrase ? form.passphrase : undefined,
      clearSecret: form.clearSecret || undefined,
      ignoreHostKeyMismatch: form.ignoreHostKeyMismatch,
      defaultRemotePath: form.defaultRemotePath.trim() || undefined
    }

    setSaving(true)
    setError(null)
    try {
      await onSave(payload)
      if (mode === 'create') {
        setForm(createEmptyForm())
      } else {
        const nextHasSecret = payload.clearSecret
          ? false
          : Boolean(payload.password || payload.passphrase || form.hasSecret)
        setForm((prev) => ({
          ...prev,
          password: '',
          passphrase: '',
          clearSecret: false,
          hasSecret: nextHasSecret
        }))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (hostId: string) => {
    if (deletingId || busy) return
    setDeletingId(hostId)
    setError(null)
    try {
      await onDelete(hostId)
      setConfirmDeleteId(null)
      if (selectedId === hostId) {
        startCreate()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingId(null)
    }
  }

  const renderStatusText = (hostId: string) => {
    const state = hostStates[hostId]?.state ?? 'disconnected'
    if (state === 'connected') return msg.host.connected
    if (state === 'connecting') return msg.host.connecting
    return msg.host.disconnected
  }

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-card wide">
        <div class="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h3 class="modal-title">{msg.host.manageHosts}</h3>
            <button type="button" class="btn btn-sm" onClick={onRefresh} disabled={busy || saving}>
              {msg.host.refreshHosts}
            </button>
            <button type="button" class="btn btn-primary btn-sm" onClick={startCreate} disabled={busy || saving}>
              + {msg.host.addHost}
            </button>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onClose} title={msg.common.close}>
            ✕
          </button>
        </div>

        <div class="modal-body">
          <div class="host-manager-layout">
            {/* 左侧：按来源分组的主机列表 */}
            <div class="host-list-col">
              {groupOrder.map(({ source, title }) => {
                const group = groupedHosts[source]
                if (group.length === 0) return null
                return (
                  <div key={source}>
                    <div class="host-group-title">
                      {title} ({group.length})
                    </div>
                    {group.map((host) => {
                      const state = hostStates[host.id]?.state ?? 'disconnected'
                      const isSelected = selectedId === host.id && mode !== 'create'
                      return (
                        <div
                          key={host.id}
                          class={`host-card ${isSelected ? 'active' : ''}`}
                          onClick={() => handleSelectHost(host)}
                          style={{ cursor: 'pointer' }}
                        >
                          <div class="host-card-info">
                            <div class="host-card-name">
                              <span class={`status-dot ${state}`} title={renderStatusText(host.id)} />
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {host.name}
                              </span>
                              {host.ignoreHostKeyMismatch && (
                                <span class="badge-warning-strong" style={{ fontSize: '10px', padding: '0 5px' }}>
                                  {msg.host.skippedFingerprintShort}
                                </span>
                              )}
                            </div>
                            <div class="host-card-sub">
                              {host.username}@{host.hostname}:{host.port}
                            </div>
                          </div>
                          <div
                            style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {state === 'connected' ? (
                              <button
                                type="button"
                                class="btn btn-sm"
                                onClick={() => onDisconnect(host.id)}
                                disabled={busy}
                              >
                                {msg.host.disconnect}
                              </button>
                            ) : (
                              <button
                                type="button"
                                class="btn btn-sm"
                                onClick={() => onConnect(host.id)}
                                disabled={busy || state === 'connecting'}
                              >
                                {state === 'connecting' ? msg.host.connecting : msg.host.connect}
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              })}

              {hosts.length === 0 && (
                <div class="pane-empty" style={{ padding: '24px 8px' }}>
                  <span>{msg.host.noHosts}</span>
                  <span style={{ fontSize: '11.5px', color: 'var(--sftp-text-dim)' }}>
                    {msg.host.noHostsHint}
                  </span>
                </div>
              )}
            </div>

            {/* 右侧：只读详情或手动配置表单 */}
            <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {mode === 'view' && selectedHost ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong style={{ fontSize: '13.5px' }}>{selectedHost.name}</strong>
                    <span class="status-pill">
                      <span class={`status-dot ${hostStates[selectedHost.id]?.state ?? 'disconnected'}`} />
                      {renderStatusText(selectedHost.id)}
                    </span>
                  </div>
                  <div class="fp-box" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div>
                      {msg.host.fieldSource}:{' '}
                      {selectedHost.source === 'orca' ? msg.host.sourceOrca : msg.host.sourceSshConfig}
                    </div>
                    <div>
                      {msg.host.fieldAddress}: {selectedHost.username}@{selectedHost.hostname}:{selectedHost.port}
                    </div>
                    <div>
                      {msg.host.fieldAuthType}: {selectedHost.authType}
                    </div>
                    {selectedHost.identityFile && (
                      <div>
                        {msg.host.fieldIdentityFile}: {selectedHost.identityFile}
                      </div>
                    )}
                    {selectedHost.proxyJump && (
                      <div>
                        {msg.host.fieldProxyJump}: {selectedHost.proxyJump}
                      </div>
                    )}
                    {selectedHost.defaultRemotePath && (
                      <div>
                        {msg.host.fieldDefaultRemotePath}: {selectedHost.defaultRemotePath}
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--sftp-text-muted)' }}>
                    {msg.host.readOnlyHint}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      class="btn btn-primary"
                      onClick={() => {
                        setSelectedId(null)
                        setMode('create')
                        setForm({
                          ...formFromHost(selectedHost),
                          id: undefined,
                          name: `${selectedHost.name} ${msg.host.customSuffix}`,
                          hasSecret: false
                        })
                      }}
                    >
                      {msg.host.cloneToManual}
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong style={{ fontSize: '13.5px' }}>
                      {mode === 'edit' ? msg.host.editHost : msg.host.addHost}
                    </strong>
                    {mode === 'edit' && form.id && (
                      confirmDeleteId === form.id ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontSize: '12px', color: 'var(--sftp-danger)' }}>
                            {msg.host.confirmDeleteInline}
                          </span>
                          <button
                            type="button"
                            class="btn btn-danger btn-sm"
                            onClick={() => handleDelete(form.id!)}
                            disabled={deletingId === form.id}
                          >
                            {deletingId === form.id ? msg.common.deleting : msg.common.confirm}
                          </button>
                          <button
                            type="button"
                            class="btn btn-sm"
                            onClick={() => setConfirmDeleteId(null)}
                            disabled={deletingId === form.id}
                          >
                            {msg.common.cancel}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          class="btn btn-danger btn-sm"
                          onClick={() => setConfirmDeleteId(form.id!)}
                          disabled={saving || busy}
                        >
                          {msg.host.deleteHost}
                        </button>
                      )
                    )}
                  </div>

                  {error && (
                    <div class="pane-error" style={{ borderRadius: 'var(--sftp-radius-sm)' }}>
                      <span>{error}</span>
                      <button type="button" class="btn btn-ghost btn-sm" onClick={() => setError(null)}>
                        ✕
                      </button>
                    </div>
                  )}

                  <div class="form-grid">
                    <div class="form-field full">
                      <label class="form-label">{msg.host.labelName}</label>
                      <input
                        type="text"
                        class="input"
                        placeholder={msg.host.placeholderName}
                        value={form.name}
                        onInput={(e) => setForm({ ...form, name: e.currentTarget.value })}
                      />
                    </div>

                    <div class="form-field">
                      <label class="form-label">{msg.host.labelHostname}</label>
                      <input
                        type="text"
                        class="input"
                        placeholder="192.168.1.100"
                        value={form.hostname}
                        onInput={(e) => setForm({ ...form, hostname: e.currentTarget.value })}
                      />
                    </div>

                    <div class="form-field">
                      <label class="form-label">{msg.host.labelPort}</label>
                      <input
                        type="number"
                        class="input"
                        min={1}
                        max={65535}
                        value={form.port}
                        onInput={(e) => setForm({ ...form, port: e.currentTarget.value })}
                      />
                    </div>

                    <div class="form-field">
                      <label class="form-label">{msg.host.labelUsername}</label>
                      <input
                        type="text"
                        class="input"
                        placeholder="root"
                        value={form.username}
                        onInput={(e) => setForm({ ...form, username: e.currentTarget.value })}
                      />
                    </div>

                    <div class="form-field">
                      <label class="form-label">{msg.host.labelAuthType}</label>
                      <select
                        class="select"
                        value={form.authType}
                        onChange={(e) => setForm({ ...form, authType: e.currentTarget.value as HostAuthType })}
                      >
                        <option value="agent">{msg.host.authAgent}</option>
                        <option value="key">{msg.host.authKey}</option>
                        <option value="password">{msg.host.authPassword}</option>
                      </select>
                    </div>

                    {form.authType === 'key' && (
                      <>
                        <div class="form-field full">
                          <label class="form-label">{msg.host.labelIdentityFile}</label>
                          <input
                            type="text"
                            class="input"
                            placeholder={msg.host.placeholderIdentityFile}
                            value={form.identityFile}
                            onInput={(e) => setForm({ ...form, identityFile: e.currentTarget.value })}
                          />
                        </div>
                        <div class="form-field full">
                          <label class="form-label">{msg.host.labelPassphrase(form.hasSecret)}</label>
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                            <input
                              type={showPassphrase ? 'text' : 'password'}
                              class="input"
                              style={{ flex: 1 }}
                              placeholder={
                                form.hasSecret ? msg.host.placeholderPassphraseSaved : msg.host.placeholderPassphraseEmpty
                              }
                              value={form.passphrase}
                              onInput={(e) => setForm({ ...form, passphrase: e.currentTarget.value })}
                            />
                            <button
                              type="button"
                              class="btn btn-sm"
                              onClick={() => setShowPassphrase((v) => !v)}
                            >
                              {showPassphrase ? msg.common.hide : msg.common.show}
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    {form.authType === 'password' && (
                      <div class="form-field full">
                        <label class="form-label">{msg.host.labelPassword(form.hasSecret)}</label>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                          <input
                            type={showPassword ? 'text' : 'password'}
                            class="input"
                            style={{ flex: 1 }}
                            placeholder={
                              form.hasSecret ? msg.host.placeholderPasswordSaved : msg.host.placeholderPasswordEmpty
                            }
                            value={form.password}
                            onInput={(e) => setForm({ ...form, password: e.currentTarget.value })}
                          />
                          <button
                            type="button"
                            class="btn btn-sm"
                            onClick={() => setShowPassword((v) => !v)}
                          >
                            {showPassword ? msg.common.hide : msg.common.show}
                          </button>
                        </div>
                      </div>
                    )}

                    {mode === 'edit' && form.hasSecret && (form.authType === 'password' || form.authType === 'key') && (
                      <div class="form-field full">
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={form.clearSecret}
                            onChange={(e) => setForm({ ...form, clearSecret: e.currentTarget.checked })}
                          />
                          <span>{msg.host.clearSavedSecret}</span>
                        </label>
                      </div>
                    )}

                    <div class="form-field">
                      <label class="form-label">{msg.host.labelProxyJump}</label>
                      <input
                        type="text"
                        class="input"
                        placeholder="user@bastion:22"
                        value={form.proxyJump}
                        onInput={(e) => setForm({ ...form, proxyJump: e.currentTarget.value })}
                      />
                    </div>

                    <div class="form-field">
                      <label class="form-label">{msg.host.labelDefaultRemotePath}</label>
                      <input
                        type="text"
                        class="input"
                        placeholder="/home/app"
                        value={form.defaultRemotePath}
                        onInput={(e) => setForm({ ...form, defaultRemotePath: e.currentTarget.value })}
                      />
                    </div>

                    {/* 现场同 IP 换机模式复选框（默认关闭） */}
                    <div class="form-field full">
                      <label class={`checkbox-card ${form.ignoreHostKeyMismatch ? 'warning' : ''}`}>
                        <input
                          type="checkbox"
                          checked={form.ignoreHostKeyMismatch}
                          onChange={(e) => setForm({ ...form, ignoreHostKeyMismatch: e.currentTarget.checked })}
                          style={{ marginTop: '2px' }}
                        />
                        <div>
                          <div style={{ fontSize: '12.5px', fontWeight: 600 }}>{msg.host.ignoreHostKeyLabel}</div>
                          <div class="checkbox-hint">{msg.host.ignoreHostKeyHint}</div>
                        </div>
                      </label>
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                    <button type="button" class="btn" onClick={onClose} disabled={saving}>
                      {msg.common.close}
                    </button>
                    <button type="submit" class="btn btn-primary" disabled={saving || busy}>
                      {saving ? msg.common.saving : mode === 'edit' ? msg.host.saveChanges : msg.host.submitAddHost}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
