import { useMemo, useState } from 'preact/hooks'
import type { TransferItemSnapshot, TransferSnapshot, TransferStatus } from '../../shared/types.ts'
import type { Messages } from '../../shared/messages.ts'
import { formatBytes } from '../../shared/file-utils.ts'
import { useMessages } from '../i18n.tsx'

export type TransferActionType =
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'retry'
  | 'pauseAll'
  | 'resumeAll'
  | 'clearCompleted'

export interface TransferPanelProps {
  snapshot: TransferSnapshot
  onAction: (action: TransferActionType, id?: string) => void
}

export interface TransferStripProps {
  snapshot: TransferSnapshot
  expanded: boolean
  onToggle: () => void
  onAction: (action: TransferActionType, id?: string) => void
}

type FilterKey = 'all' | 'active' | 'error' | 'completed'

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '-'
  return `${formatBytes(bps)}/s`
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '-'
  const total = Math.ceil(seconds)
  if (total < 60) return `${total}s`
  const mins = Math.floor(total / 60)
  const secs = total % 60
  if (mins < 60) return `${mins}m ${secs}s`
  const hrs = Math.floor(mins / 60)
  return `${hrs}h ${mins % 60}m`
}

function statusLabel(item: TransferItemSnapshot, msg: Messages): string {
  if (item.status === 'active' && item.phase === 'verifying') {
    return msg.transfer.statusVerifying
  }
  switch (item.status) {
    case 'queued':
      return msg.transfer.statusQueued
    case 'active':
      return msg.transfer.statusActive
    case 'paused':
      return msg.transfer.statusPaused
    case 'completed':
      return msg.transfer.statusCompleted
    case 'skipped':
      return msg.transfer.statusSkipped
    case 'error':
      return msg.transfer.statusError
    case 'cancelled':
      return msg.transfer.statusCancelled
  }
}

function progressClass(status: TransferStatus): string {
  if (status === 'completed') return 'completed'
  if (status === 'error') return 'error'
  if (status === 'paused') return 'paused'
  return ''
}

function matchesFilter(item: TransferItemSnapshot, filter: FilterKey): boolean {
  if (filter === 'all') return true
  if (filter === 'active') {
    return item.status === 'active' || item.status === 'queued' || item.status === 'paused'
  }
  if (filter === 'error') return item.status === 'error'
  if (filter === 'completed') {
    return item.status === 'completed' || item.status === 'skipped' || item.status === 'cancelled'
  }
  return true
}

export function TransferPanel({ snapshot, onAction }: TransferPanelProps) {
  const msg = useMessages()
  const [filter, setFilter] = useState<FilterKey>('all')

  const filteredItems = useMemo(
    () => snapshot.items.filter((item) => matchesFilter(item, filter)),
    [snapshot.items, filter]
  )

  const inProgressCount = snapshot.activeCount + snapshot.queuedCount + snapshot.pausedCount
  const finishedCount = snapshot.items.filter(
    (item) => item.status === 'completed' || item.status === 'skipped' || item.status === 'cancelled'
  ).length
  const canPauseAll = snapshot.activeCount + snapshot.queuedCount > 0
  const canResumeAll = snapshot.pausedCount > 0
  const canClearCompleted = snapshot.items.some(
    (item) => item.status === 'completed' || item.status === 'skipped' || item.status === 'cancelled'
  )

  return (
    <div class="transfer-panel">
      <div class="transfer-toolbar">
        <button
          type="button"
          class={`btn btn-sm ${filter === 'all' ? 'btn-active' : ''}`}
          onClick={() => setFilter('all')}
        >
          {msg.transfer.filterAll(snapshot.items.length)}
        </button>
        <button
          type="button"
          class={`btn btn-sm ${filter === 'active' ? 'btn-active' : ''}`}
          onClick={() => setFilter('active')}
        >
          {msg.transfer.filterActive(inProgressCount)}
        </button>
        <button
          type="button"
          class={`btn btn-sm ${filter === 'error' ? 'btn-active' : ''}`}
          style={snapshot.errorCount > 0 ? { color: 'var(--sftp-danger)' } : undefined}
          onClick={() => setFilter('error')}
        >
          {msg.transfer.filterError(snapshot.errorCount)}
        </button>
        <button
          type="button"
          class={`btn btn-sm ${filter === 'completed' ? 'btn-active' : ''}`}
          onClick={() => setFilter('completed')}
        >
          {msg.transfer.filterCompleted(finishedCount)}
        </button>

        <div class="toolbar-spacer" />

        <button
          type="button"
          class="btn btn-sm"
          disabled={!canPauseAll}
          onClick={() => onAction('pauseAll')}
        >
          {msg.transfer.pauseAll}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          disabled={!canResumeAll}
          onClick={() => onAction('resumeAll')}
        >
          {msg.transfer.resumeAll}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          disabled={!canClearCompleted}
          onClick={() => onAction('clearCompleted')}
        >
          {msg.transfer.clearCompleted}
        </button>
      </div>

      <div class="transfer-list">
        {filteredItems.length === 0 ? (
          <div class="pane-empty">{msg.transfer.empty}</div>
        ) : (
          filteredItems.map((item) => {
            const isVerifying = item.status === 'active' && item.phase === 'verifying'
            const verifyTotal = item.verifyTotalBytes ?? item.totalBytes
            const verifiedBytes = Math.min(verifyTotal, item.verifiedBytes ?? 0)
            const verifyPct =
              verifyTotal > 0 ? Math.max(0, Math.min(100, Math.round((verifiedBytes / verifyTotal) * 100))) : 0
            const pct = isVerifying ? verifyPct : Math.max(0, Math.min(100, Math.round(item.percent)))
            const canPause = item.status === 'active' || item.status === 'queued'
            const canResume = item.status === 'paused'
            const canRetry = item.status === 'error' || item.status === 'cancelled'
            const canCancel = item.status === 'active' || item.status === 'queued' || item.status === 'paused'

            return (
              <div key={item.id} class={`transfer-item ${item.status === 'error' ? 'error' : ''}`}>
                <div class="transfer-item-top">
                  <span class={`transfer-dir-tag ${item.direction}`}>
                    {item.direction === 'upload' ? msg.transfer.dirUpload : msg.transfer.dirDownload}
                  </span>
                  <span class="transfer-filename" title={`${item.sourcePath} → ${item.targetPath}`}>
                    {item.fileName}
                  </span>
                  <div class="toolbar-spacer" />
                  <span
                    style={{
                      fontSize: '11.5px',
                      color: isVerifying ? 'var(--sftp-accent)' : 'var(--sftp-text-muted)',
                      flexShrink: 0
                    }}
                  >
                    {statusLabel(item, msg)}
                  </span>
                  {canPause && (
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => onAction('pause', item.id)}
                    >
                      {msg.transfer.pause}
                    </button>
                  )}
                  {canResume && (
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => onAction('resume', item.id)}
                    >
                      {msg.transfer.resume}
                    </button>
                  )}
                  {canRetry && (
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => onAction('retry', item.id)}
                    >
                      {msg.transfer.retry}
                    </button>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      onClick={() => onAction('cancel', item.id)}
                    >
                      {msg.transfer.cancel}
                    </button>
                  )}
                </div>

                <div class="transfer-progress-track">
                  <div
                    class={`transfer-progress-fill ${progressClass(item.status)}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div class="transfer-meta">
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    title={`${item.sourcePath} → ${item.targetPath}`}
                  >
                    {isVerifying
                      ? msg.transfer.verifiedProgress(
                          item.hostName,
                          formatBytes(verifiedBytes),
                          formatBytes(verifyTotal)
                        )
                      : `${item.hostName} · ${formatBytes(item.transferredBytes)} / ${formatBytes(item.totalBytes)}`}
                  </span>
                  <span style={{ flexShrink: 0 }}>
                    {pct}%
                    {isVerifying
                      ? msg.transfer.integrityCheckTag
                      : item.status === 'active'
                        ? ` · ${formatSpeed(item.speedBps)} · ETA ${formatEta(item.etaSeconds)}`
                        : ''}
                  </span>
                </div>

                {item.error && <div class="transfer-error-text">{item.error}</div>}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

export function TransferStrip({ snapshot, expanded, onToggle, onAction }: TransferStripProps) {
  const msg = useMessages()
  const { totalPercent, totalSpeedBps, inProgressCount, verifyingCount, verifyPercent } = useMemo(() => {
    let totalBytes = 0
    let transferredBytes = 0
    let speed = 0
    let pending = 0
    let verifying = 0
    let verifiedTotal = 0
    let verifiedDone = 0
    for (const item of snapshot.items) {
      if (item.status === 'active' || item.status === 'queued' || item.status === 'paused') {
        totalBytes += item.totalBytes
        transferredBytes += item.transferredBytes
        pending += 1
        if (item.status === 'active') {
          speed += item.speedBps
          if (item.phase === 'verifying') {
            verifying += 1
            const vTotal = item.verifyTotalBytes ?? item.totalBytes
            verifiedTotal += vTotal
            verifiedDone += Math.min(vTotal, item.verifiedBytes ?? 0)
          }
        }
      }
    }
    const pct =
      totalBytes > 0
        ? Math.max(0, Math.min(100, Math.round((transferredBytes / totalBytes) * 100)))
        : snapshot.errorCount === 0 && snapshot.completedCount > 0 && pending === 0
          ? 100
          : 0
    const vPct =
      verifiedTotal > 0 ? Math.max(0, Math.min(100, Math.round((verifiedDone / verifiedTotal) * 100))) : 0
    return {
      totalPercent: pct,
      totalSpeedBps: speed,
      inProgressCount: pending,
      verifyingCount: verifying,
      verifyPercent: vPct
    }
  }, [snapshot])

  const hasError = snapshot.errorCount > 0
  const allActiveVerifying =
    snapshot.activeCount > 0 && verifyingCount === snapshot.activeCount
  const displayPercent = allActiveVerifying ? verifyPercent : totalPercent

  return (
    <div class="transfer-drawer-container">
      <div
        class={`transfer-compact-bar ${hasError ? 'has-error' : ''}`}
        onClick={onToggle}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onToggle()
          }
        }}
        title={expanded ? msg.transfer.collapseDrawerTooltip : msg.transfer.expandDrawerTooltip}
      >
        <span style={{ fontWeight: 600 }}>
          {expanded ? '▾' : '▸'} {msg.transfer.title}
        </span>

        {snapshot.items.length === 0 ? (
          <span style={{ color: 'var(--sftp-text-muted)' }}>{msg.transfer.empty}</span>
        ) : (
          <>
            <div class="compact-progress-track">
              <div class="compact-progress-fill" style={{ width: `${displayPercent}%` }} />
            </div>
            <span style={{ fontFamily: 'var(--sftp-font-mono)' }}>{displayPercent}%</span>
            {inProgressCount > 0 && (
              <span style={{ color: 'var(--sftp-text-muted)' }}>
                {msg.transfer.stripActive(snapshot.activeCount)}
                {verifyingCount > 0
                  ? allActiveVerifying
                    ? msg.transfer.stripVerifyingAll(verifyingCount)
                    : msg.transfer.stripVerifyingPartial(verifyingCount, verifyPercent)
                  : ''}
                {snapshot.queuedCount > 0 ? msg.transfer.stripQueued(snapshot.queuedCount) : ''}
                {snapshot.pausedCount > 0 ? msg.transfer.stripPaused(snapshot.pausedCount) : ''}
              </span>
            )}
            {totalSpeedBps > 0 && (
              <span style={{ fontFamily: 'var(--sftp-font-mono)', color: 'var(--sftp-text-muted)' }}>
                {formatSpeed(totalSpeedBps)}
              </span>
            )}
            {hasError && (
              <span style={{ color: 'var(--sftp-danger)', fontWeight: 600 }}>
                {msg.transfer.stripError(snapshot.errorCount)}
              </span>
            )}
            {inProgressCount === 0 && snapshot.completedCount > 0 && (
              <span style={{ color: 'var(--sftp-success)' }}>
                {msg.transfer.stripCompleted(snapshot.completedCount)}
              </span>
            )}
            {inProgressCount === 0 && snapshot.skippedCount > 0 && (
              <span style={{ color: 'var(--sftp-text-muted)' }}>
                {msg.transfer.stripSkipped(snapshot.skippedCount)}
              </span>
            )}
          </>
        )}

        <div class="toolbar-spacer" />
        <span style={{ color: 'var(--sftp-text-dim)', fontSize: '11.5px' }}>
          {expanded ? msg.transfer.collapse : msg.transfer.expand}
        </span>
      </div>

      {expanded && (
        <div class="transfer-drawer-body">
          <TransferPanel snapshot={snapshot} onAction={onAction} />
        </div>
      )}
    </div>
  )
}
