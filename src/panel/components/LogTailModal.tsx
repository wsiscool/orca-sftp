import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { MSG } from '../../shared/messages.ts'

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
              {MSG.tail.title}：{title}
            </h3>
            <span class="status-pill">
              <span class={`status-dot ${running ? 'connected' : 'disconnected'}`} />
              {running ? MSG.tail.running : MSG.tail.stopped}
            </span>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onClose} title="关闭并停止追踪">
            ✕
          </button>
        </div>

        <div class="log-toolbar">
          <input
            type="text"
            class="input filter-input"
            style={{ maxWidth: '240px' }}
            placeholder={MSG.tail.filterPlaceholder}
            value={filterText}
            onInput={(e) => setFilterText(e.currentTarget.value)}
          />
          <button
            type="button"
            class={`btn btn-sm ${autoScroll ? 'btn-active' : ''}`}
            onClick={() => setAutoScroll((v) => !v)}
          >
            {autoScroll ? MSG.tail.pauseScroll : MSG.tail.resumeScroll}
          </button>
          <button
            type="button"
            class={`btn btn-sm ${wrapLines ? 'btn-active' : ''}`}
            onClick={() => setWrapLines((v) => !v)}
          >
            {MSG.tail.wrapLines}
          </button>
          <button type="button" class="btn btn-sm" onClick={onClear}>
            {MSG.tail.clear}
          </button>
          {running && (
            <button type="button" class="btn btn-danger btn-sm" onClick={onStop}>
              {MSG.tail.stop}
            </button>
          )}
          <span style={{ marginLeft: 'auto', fontSize: '11.5px', color: 'var(--sftp-text-muted)' }}>
            共 {filteredLines.length} / {lines.length} 行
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
            <div style={{ color: '#64748b' }}>暂无匹配日志输出...</div>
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
