import { useEffect, useState } from 'preact/hooks'
import type { FileEntry } from '../../shared/types.ts'
import { formatModeOctal, parseOctalMode } from '../../shared/file-utils.ts'

export interface PromptInputModalProps {
  title: string
  label: string
  initialValue?: string
  placeholder?: string
  confirmLabel?: string
  busy?: boolean
  onConfirm: (value: string) => void
  onCancel: () => void
}

export function PromptInputModal({
  title,
  label,
  initialValue = '',
  placeholder,
  confirmLabel = '确定',
  busy = false,
  onConfirm,
  onCancel
}: PromptInputModalProps) {
  const [value, setValue] = useState(initialValue)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = (e: Event) => {
    e.preventDefault()
    if (busy) return
    const trimmed = value.trim()
    if (!trimmed) {
      setError('名称不能为空')
      return
    }
    if (trimmed.includes('/') || trimmed.includes('\\') || trimmed === '.' || trimmed === '..') {
      setError('名称不能包含路径分隔符或相对路径符号')
      return
    }
    setError(null)
    onConfirm(trimmed)
  }

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <form class="modal-card" onSubmit={handleSubmit}>
        <div class="modal-header">
          <h3 class="modal-title">{title}</h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy}>
            ✕
          </button>
        </div>
        <div class="modal-body">
          <div class="form-field">
            <label class="form-label">{label}</label>
            <input
              type="text"
              class="input"
              value={value}
              placeholder={placeholder}
              autoFocus
              onInput={(e) => {
                setValue(e.currentTarget.value)
                setError(null)
              }}
            />
            {error && <span style={{ fontSize: '12px', color: 'var(--sftp-danger)' }}>{error}</span>}
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="submit" class="btn btn-primary" disabled={busy}>
            {busy ? '处理中...' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}

export interface DeleteConfirmModalProps {
  sideLabel: string
  entries: FileEntry[]
  busy?: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}

export function DeleteConfirmModal({
  sideLabel,
  entries,
  busy = false,
  error = null,
  onConfirm,
  onCancel
}: DeleteConfirmModalProps) {
  const hasDir = entries.some((item) => item.isDirectory)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return (
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel()
      }}
    >
      <div class="modal-card">
        <div class="modal-header">
          <h3 class="modal-title" style={{ color: 'var(--sftp-danger)' }}>
            确认删除（{sideLabel}）
          </h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} title="关闭 (ESC)">
            ✕
          </button>
        </div>
        <div class="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ fontSize: '12.5px' }}>
            即将永久删除以下 <strong>{entries.length}</strong> 个项目，此操作不可撤销：
            {hasDir ? '（包含文件夹，将递归删除其全部子内容）' : ''}
          </div>
          <div class="conflict-list">
            {entries.slice(0, 20).map((item) => (
              <div class="conflict-row" key={item.path}>
                <div class="conflict-path">
                  {item.isDirectory ? '📁 ' : '📄 '}
                  {item.path}
                </div>
              </div>
            ))}
            {entries.length > 20 && (
              <div style={{ fontSize: '12px', color: 'var(--sftp-text-muted)' }}>
                ...以及其余 {entries.length - 20} 项
              </div>
            )}
          </div>
          {error && (
            <div style={{ fontSize: '12px', color: 'var(--sftp-danger)', lineHeight: '1.5' }}>
              删除失败：{error}
            </div>
          )}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" onClick={onCancel}>
            {busy ? '关闭窗口' : '取消'}
          </button>
          <button type="button" class="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? '删除中...' : '确认删除'}
          </button>
        </div>
      </div>
    </div>
  )
}

export interface ChmodModalProps {
  entry: FileEntry
  busy?: boolean
  onConfirm: (mode: string) => void
  onCancel: () => void
}

function formatRwxPreview(input: string): string | null {
  try {
    const val = parseOctalMode(input)
    const triplet = (n: number) => `${n & 4 ? 'r' : '-'}${n & 2 ? 'w' : '-'}${n & 1 ? 'x' : '-'}`
    return `${triplet((val >> 6) & 7)} ${triplet((val >> 3) & 7)} ${triplet(val & 7)}`
  } catch {
    return null
  }
}

export function ChmodModal({ entry, busy = false, onConfirm, onCancel }: ChmodModalProps) {
  const initial = entry.mode !== undefined ? formatModeOctal(entry.mode) : '644'
  const [mode, setMode] = useState(initial === '-' ? '644' : initial)
  const [error, setError] = useState<string | null>(null)
  const preview = formatRwxPreview(mode)

  const handleSubmit = (e: Event) => {
    e.preventDefault()
    if (busy) return
    try {
      parseOctalMode(mode)
      setError(null)
      onConfirm(mode.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <form class="modal-card" onSubmit={handleSubmit}>
        <div class="modal-header">
          <h3 class="modal-title">修改权限 (chmod)</h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy}>
            ✕
          </button>
        </div>
        <div class="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div class="fp-box">{entry.path}</div>
          <div class="form-field">
            <label class="form-label">八进制权限模式（如 644、755、0600）</label>
            <input
              type="text"
              class="input"
              style={{ fontFamily: 'var(--sftp-font-mono)' }}
              value={mode}
              autoFocus
              onInput={(e) => {
                setMode(e.currentTarget.value)
                setError(null)
              }}
            />
            <div style={{ fontSize: '12px', color: 'var(--sftp-text-muted)', fontFamily: 'var(--sftp-font-mono)' }}>
              权限预览：{preview ?? '格式无效'}
            </div>
            {error && <span style={{ fontSize: '12px', color: 'var(--sftp-danger)' }}>{error}</span>}
            <div class="chmod-presets">
              {['644', '755', '600', '700', '775'].map((preset) => (
                <button
                  type="button"
                  key={preset}
                  class={`btn btn-sm ${mode.trim() === preset ? 'btn-active' : ''}`}
                  onClick={() => {
                    setMode(preset)
                    setError(null)
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="submit" class="btn btn-primary" disabled={busy || !preview}>
            {busy ? '应用中...' : '应用权限'}
          </button>
        </div>
      </form>
    </div>
  )
}

export interface PasswordPromptModalProps {
  hostName: string
  targetLabel: string
  errorHint?: string
  busy?: boolean
  onConfirm: (password: string, remember: boolean) => void
  onCancel: () => void
}

export function PasswordPromptModal({
  hostName,
  targetLabel,
  errorHint,
  busy = false,
  onConfirm,
  onCancel
}: PasswordPromptModalProps) {
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(true)

  const handleSubmit = (e: Event) => {
    e.preventDefault()
    if (busy || !password) return
    onConfirm(password, remember)
  }

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <form class="modal-card" onSubmit={handleSubmit}>
        <div class="modal-header">
          <h3 class="modal-title">输入 SSH 登录密码</h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy}>
            ✕
          </button>
        </div>
        <div class="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ fontSize: '12px', color: 'var(--sftp-text-muted)' }}>
            正在连接 <strong>{hostName}</strong>（<span style={{ fontFamily: 'var(--sftp-font-mono)' }}>{targetLabel}</span>）
          </div>
          {errorHint && (
            <div style={{ fontSize: '12px', color: 'var(--sftp-danger)', lineHeight: '1.5' }}>
              {errorHint}
            </div>
          )}
          <div class="form-field">
            <label class="form-label">密码</label>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                class="input"
                style={{ flex: 1 }}
                placeholder="请输入 SSH 密码"
                value={password}
                autoFocus
                onInput={(e) => setPassword(e.currentTarget.value)}
              />
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setShowPassword((prev) => !prev)}
                title={showPassword ? '隐藏密码' : '显示密码'}
              >
                {showPassword ? '隐藏' : '显示'}
              </button>
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.currentTarget.checked)}
            />
            <span>安全记住密码（保存到系统加密凭据库）</span>
          </label>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="submit" class="btn btn-primary" disabled={busy || !password}>
            {busy ? '连接中...' : '确定并连接'}
          </button>
        </div>
      </form>
    </div>
  )
}
