import type { ConflictResolution, TransferConflict, TransferDirection } from '../../shared/types.ts'
import { formatBytes } from '../../shared/file-utils.ts'
import { useMessages } from '../i18n.tsx'

export interface ConflictModalProps {
  direction: TransferDirection
  hostName: string
  conflicts: TransferConflict[]
  busy: boolean
  onResolve: (resolution: ConflictResolution) => void
  onCancel: () => void
}

function formatTime(ms: number): string {
  if (!ms) return '-'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function ConflictModal({
  direction,
  hostName,
  conflicts,
  busy,
  onResolve,
  onCancel
}: ConflictModalProps) {
  const msg = useMessages()
  const targetSideLabel =
    direction === 'upload' ? msg.transfer.conflictRemoteTarget(hostName) : msg.transfer.conflictLocalTarget

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-card wide" style={{ maxWidth: '580px' }}>
        <div class="modal-header">
          <h3 class="modal-title">{msg.transfer.conflictTitle}</h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy} title={msg.common.close}>
            ✕
          </button>
        </div>

        <div class="modal-body">
          <div style={{ fontSize: '12.5px', color: 'var(--sftp-text-muted)' }}>
            {msg.transfer.conflictDesc(targetSideLabel, conflicts.length)}
          </div>

          <div class="conflict-list">
            {conflicts.map((item) => (
              <div class="conflict-row" key={item.targetPath}>
                <div class="conflict-path">{item.targetPath}</div>
                <div class="conflict-sizes">
                  {msg.transfer.conflictSizes(
                    formatBytes(item.sourceSize),
                    formatBytes(item.targetSize),
                    formatTime(item.targetMtimeMs)
                  )}
                </div>
                <div class="conflict-sizes">
                  {msg.transfer.conflictRenameHint}
                  <code>{item.suggestedName}</code>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div class="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button type="button" class="btn btn-ghost" onClick={onCancel} disabled={busy}>
            {msg.transfer.conflictCancelAction}
          </button>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button type="button" class="btn" onClick={() => onResolve('skip')} disabled={busy}>
              {msg.transfer.conflictSkip}
            </button>
            <button type="button" class="btn" onClick={() => onResolve('rename')} disabled={busy}>
              {msg.transfer.conflictRename}
            </button>
            <button type="button" class="btn btn-danger" onClick={() => onResolve('overwrite')} disabled={busy}>
              {msg.transfer.conflictOverwrite}
            </button>
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => onResolve('backup-overwrite')}
              disabled={busy}
            >
              {msg.transfer.conflictBackupOverwrite}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
