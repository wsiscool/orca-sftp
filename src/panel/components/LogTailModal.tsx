import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n.tsx'

export interface LogTailModalProps {
  title: string
  path: string
  lines: string[]
  running: boolean
  endedReason?: string
  onClear: () => void
  onStop: () => void
  onClose: () => void
}

export function LogTailModal({
  title,
  path,
  lines,
  running,
  endedReason,
  onClear,
  onStop,
  onClose
}: LogTailModalProps) {
  const msg = useMessages()
  const [filterText, setFilterText] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const [wrapLines, setWrapLines] = useState(true)
  const viewportRef = useRef<HTMLDivElement>(null)

  const filteredLines = useMemo(() => {
    const keyword = filterText.trim().toLowerCase()
    if (!keyword) return lines
    return lines.filter((line) => line.toLowerCase().includes(keyword))
  }, [lines, filterText])

  useEffect(() => {
    if (!autoScroll) return
    const el = viewportRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [filteredLines, autoScroll])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-card xl">
        <div class="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <h3 class="modal-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {msg.tail.title}: {title}
            </h3>
            <span class="status-pill">
              <span class={`status-dot ${running ? 'connected' : 'disconnected'}`} />
              {running ? msg.tail.running : msg.tail.stopped}
            </span>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onClose} title={msg.tail.closeAndStop}>
            ✕
          </button>
        </div>

        <div class="log-toolbar">
          <input
            type="text"
            class="input filter-input"
            style={{ maxWidth: '240px' }}
            placeholder={msg.tail.filterPlaceholder}
            value={filterText}
            onInput={(e) => setFilterText(e.currentTarget.value)}
          />
          <button
            type="button"
            class={`btn btn-sm ${autoScroll ? 'btn-active' : ''}`}
            onClick={() => setAutoScroll((v) => !v)}
          >
            {autoScroll ? msg.tail.pauseScroll : msg.tail.resumeScroll}
          </button>
          <button
            type="button"
            class={`btn btn-sm ${wrapLines ? 'btn-active' : ''}`}
            onClick={() => setWrapLines((v) => !v)}
          >
            {msg.tail.wrapLines}
          </button>
          <button type="button" class="btn btn-sm" onClick={onClear}>
            {msg.tail.clear}
          </button>
          {running && (
            <button type="button" class="btn btn-danger btn-sm" onClick={onStop}>
              {msg.tail.stop}
            </button>
          )}
          <span style={{ marginLeft: 'auto', fontSize: '11.5px', color: 'var(--sftp-text-muted)' }}>
            {msg.tail.lineCount(filteredLines.length, lines.length)}
          </span>
        </div>

        <div
          style={{
            padding: '4px 14px',
            fontSize: '11.5px',
            color: 'var(--sftp-text-muted)',
            borderBottom: '1px solid var(--sftp-border)',
            fontFamily: 'var(--sftp-font-mono)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          {path}
          {endedReason ? ` · ${endedReason}` : ''}
        </div>

        <div ref={viewportRef} class={`log-viewport ${wrapLines ? 'wrap' : ''}`}>
          {filteredLines.length === 0 ? (
            <div style={{ color: '#64748b' }}>{msg.tail.noMatchingLines}</div>
          ) : (
            filteredLines.map((line, idx) => (
              <div class="log-line" key={idx}>
                {line || ' '}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
