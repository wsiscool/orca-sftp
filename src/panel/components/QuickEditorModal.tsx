import { useEffect, useRef, useState } from 'preact/hooks'
import type { EditorFilePayload, LineEnding } from '../../shared/types.ts'
import { formatBytes } from '../../shared/file-utils.ts'
import { useMessages } from '../i18n.tsx'

export interface QuickEditorModalProps {
  file: EditorFilePayload
  onSave: (
    content: string,
    lineEnding: LineEnding,
    options: { expectedHash?: string; force?: boolean; recreate?: boolean }
  ) => Promise<{ contentHash: string }>
  onReload: () => Promise<EditorFilePayload>
  onClose: () => void
}

type EditorConflictKind = 'modified' | 'deleted' | 'too-large'

function detectConflictKind(message: string): EditorConflictKind {
  if (message.includes('删除或移动') || message.includes('deleted or moved')) return 'deleted'
  if (message.includes('超过可校验大小上限') || message.includes('verification size limit')) return 'too-large'
  return 'modified'
}

export function QuickEditorModal({ file, onSave, onReload, onClose }: QuickEditorModalProps) {
  const msg = useMessages()
  const [content, setContent] = useState(file.content)
  const [savedContent, setSavedContent] = useState(file.content)
  const [lineEnding, setLineEnding] = useState<LineEnding>(file.lineEnding)
  const [savedLineEnding, setSavedLineEnding] = useState<LineEnding>(file.lineEnding)
  const [currentHash, setCurrentHash] = useState<string>(file.contentHash)
  const [saving, setSaving] = useState(false)
  const [statusKey, setStatusKey] = useState<'none' | 'saving' | 'saved' | 'reloaded'>('none')
  const [errorText, setErrorText] = useState<string | null>(null)
  const [conflictKind, setConflictKind] = useState<EditorConflictKind | null>(null)
  const [confirmingClose, setConfirmingClose] = useState(false)

  const dirty = content !== savedContent || lineEnding !== savedLineEnding
  const statusText =
    statusKey === 'saving'
      ? msg.editor.saving
      : statusKey === 'saved'
        ? msg.editor.saved
        : statusKey === 'reloaded'
          ? msg.editor.reloaded
          : ''

  const handleSave = async (mode: 'normal' | 'force' | 'recreate' = 'normal') => {
    if (saving) return
    setSaving(true)
    setErrorText(null)
    setConflictKind(null)
    setStatusKey('saving')
    try {
      const res = await onSave(content, lineEnding, {
        expectedHash: currentHash,
        force: mode === 'force',
        recreate: mode === 'recreate'
      })
      setSavedContent(content)
      setSavedLineEnding(lineEnding)
      setCurrentHash(res.contentHash)
      setStatusKey('saved')
      setConfirmingClose(false)
    } catch (err) {
      setStatusKey('none')
      const errMsg = err instanceof Error ? err.message : String(err)
      if (errMsg.includes('EDITOR_CONFLICT:')) {
        setConflictKind(detectConflictKind(errMsg))
      } else {
        setErrorText(errMsg)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleReload = async () => {
    if (saving) return
    setSaving(true)
    setErrorText(null)
    try {
      const fresh = await onReload()
      setContent(fresh.content)
      setSavedContent(fresh.content)
      setLineEnding(fresh.lineEnding)
      setSavedLineEnding(fresh.lineEnding)
      setCurrentHash(fresh.contentHash)
      setConflictKind(null)
      setStatusKey('reloaded')
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const requestClose = () => {
    if (saving) return
    if (dirty && !confirmingClose) {
      setConfirmingClose(true)
      return
    }
    onClose()
  }

  const actionsRef = useRef({ handleSave, requestClose })
  actionsRef.current = { handleSave, requestClose }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void actionsRef.current.handleSave()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        actionsRef.current.requestClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-card xl">
        <div class="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <h3 class="modal-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {msg.editor.title}: {file.name}
            </h3>
            {dirty && <span class="unsaved-dot" title={msg.editor.unsaved} />}
            <span style={{ fontSize: '11.5px', color: 'var(--sftp-text-muted)' }}>
              {dirty ? msg.editor.unsaved : statusText}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <select
              class="select"
              style={{ height: '24px', fontSize: '11.5px' }}
              value={lineEnding}
              onChange={(e) => setLineEnding((e.currentTarget.value as LineEnding) || 'lf')}
              title={msg.editor.lineEndingTooltip}
            >
              <option value="lf">LF</option>
              <option value="crlf">CRLF</option>
            </select>
            <button type="button" class="btn btn-primary btn-sm" onClick={() => void handleSave('normal')} disabled={saving}>
              {saving ? msg.editor.saving : msg.editor.save}
            </button>
            <button type="button" class="btn btn-ghost btn-icon" onClick={requestClose} title={msg.common.close}>
              ✕
            </button>
          </div>
        </div>

        <div
          style={{
            padding: '5px 14px',
            fontSize: '11.5px',
            color: 'var(--sftp-text-muted)',
            borderBottom: '1px solid var(--sftp-border)',
            fontFamily: 'var(--sftp-font-mono)',
            display: 'flex',
            justifyContent: 'space-between',
            gap: '8px'
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.path}</span>
          <span style={{ flexShrink: 0 }}>
            {file.side === 'local' ? msg.common.local : msg.common.remote} · {formatBytes(file.size)}
          </span>
        </div>

        {conflictKind && (
          <div class="inline-confirm-bar">
            <span>
              {conflictKind === 'deleted'
                ? msg.editor.conflictDeleted
                : conflictKind === 'too-large'
                  ? msg.editor.conflictTooLarge
                  : msg.editor.conflictModified}
            </span>
            <div style={{ display: 'flex', gap: '6px' }}>
              {conflictKind === 'deleted' ? (
                <button type="button" class="btn btn-sm" disabled={saving} onClick={() => setConflictKind(null)}>
                  {msg.common.cancel}
                </button>
              ) : (
                <button type="button" class="btn btn-sm" disabled={saving} onClick={() => void handleReload()}>
                  {conflictKind === 'too-large' ? msg.editor.tryReload : msg.editor.reloadLatest}
                </button>
              )}
              <button
                type="button"
                class="btn btn-danger btn-sm"
                disabled={saving}
                onClick={() => void handleSave(conflictKind === 'deleted' ? 'recreate' : 'force')}
              >
                {conflictKind === 'deleted' ? msg.editor.recreateFile : msg.editor.overwriteAnyway}
              </button>
            </div>
          </div>
        )}

        {confirmingClose && (
          <div class="inline-confirm-bar">
            <span>{msg.editor.closeConfirm}</span>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button type="button" class="btn btn-sm" onClick={() => setConfirmingClose(false)}>
                {msg.editor.continueEditing}
              </button>
              <button type="button" class="btn btn-danger btn-sm" onClick={onClose}>
                {msg.editor.discardAndClose}
              </button>
            </div>
          </div>
        )}

        {errorText && (
          <div class="pane-error">
            <span>{errorText}</span>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setErrorText(null)}>
              {msg.common.close}
            </button>
          </div>
        )}

        <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          <textarea
            class="editor-textarea"
            value={content}
            spellcheck={false}
            onInput={(e) => {
              setContent(e.currentTarget.value)
              setStatusKey('none')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault()
                const el = e.currentTarget
                const start = el.selectionStart
                const end = el.selectionEnd
                const next = `${content.slice(0, start)}  ${content.slice(end)}`
                setContent(next)
                requestAnimationFrame(() => {
                  el.selectionStart = el.selectionEnd = start + 2
                })
              }
            }}
          />
        </div>
      </div>
    </div>
  )
}
