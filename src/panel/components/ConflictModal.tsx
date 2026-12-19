import type { ConflictResolution, TransferConflict, TransferDirection } from '../../shared/types.ts'
import { MSG } from '../../shared/messages.ts'
import { formatBytes } from '../../shared/file-utils.ts'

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
  const targetSideLabel = direction === 'upload' ? `远程主机「${hostName}」` : '本地电脑'

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-card wide" style={{ maxWidth: '580px' }}>
        <div class="modal-header">
          <h3 class="modal-title">{MSG.transfer.conflictTitle}</h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy} title="关闭">
            ✕
          </button>
        </div>

        <div class="modal-body">
          <div style={{ fontSize: '12.5px', color: 'var(--sftp-text-muted)' }}>
            在 {targetSideLabel} 检测到 <strong>{conflicts.length}</strong> 个同名目标文件。请选择处理策略：
          </div>

          <div class="conflict-list">
            {conflicts.map((item) => (
              <div class="conflict-row" key={item.targetPath}>
                <div class="conflict-path">{item.targetPath}</div>
                <div class="conflict-sizes">
                  源文件：{formatBytes(item.sourceSize)} → 目标现有：{formatBytes(item.targetSize)}（修改于{' '}
                  {formatTime(item.targetMtimeMs)}）
                </div>
                <div class="conflict-sizes">
                  若选择自动重命名，将保存为：<code>{item.suggestedName}</code>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div class="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button type="button" class="btn btn-ghost" onClick={onCancel} disabled={busy}>
            取消操作
          </button>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button type="button" class="btn" onClick={() => onResolve('skip')} disabled={busy}>
              {MSG.transfer.conflictSkip}
            </button>
            <button type="button" class="btn" onClick={() => onResolve('rename')} disabled={busy}>
              {MSG.transfer.conflictRename}
            </button>
            <button type="button" class="btn btn-danger" onClick={() => onResolve('overwrite')} disabled={busy}>
              {MSG.transfer.conflictOverwrite}
            </button>
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => onResolve('backup-overwrite')}
              disabled={busy}
            >
              {MSG.transfer.conflictBackupOverwrite}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
