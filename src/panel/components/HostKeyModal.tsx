import type { HostKeyPrompt } from '../../shared/types.ts'
import { MSG } from '../../shared/messages.ts'

export interface HostKeyModalProps {
  prompt: HostKeyPrompt
  busy: boolean
  onConfirm: (mode: 'trust' | 'replace') => void
  onCancel: () => void
}

export function HostKeyModal({ prompt, busy, onConfirm, onCancel }: HostKeyModalProps) {
  const isMismatch = prompt.kind === 'mismatch'

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-header">
          <h3 class="modal-title" style={{ color: isMismatch ? 'var(--sftp-danger)' : 'var(--sftp-warning)' }}>
            {isMismatch ? MSG.hostKey.mismatchTitle : MSG.hostKey.unknownTitle}
          </h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy} title="关闭">
            ✕
          </button>
        </div>

        <div class="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ fontSize: '12.5px', lineHeight: 1.55 }}>
            {isMismatch ? MSG.hostKey.mismatchDesc : MSG.hostKey.unknownDesc}
          </div>

          <div class="form-field">
            <span class="form-label">目标主机</span>
            <div class="fp-box">
              {prompt.hostName} ({prompt.hostname}:{prompt.port}) · {prompt.algorithm}
            </div>
          </div>

          {isMismatch && prompt.previousFingerprint && (
            <div class="form-field">
              <span class="form-label">本地 known_hosts 原有指纹</span>
              <div class="fp-box">{prompt.previousFingerprint}</div>
            </div>
          )}

          <div class="form-field">
            <span class="form-label">{isMismatch ? '当前设备返回的新指纹' : '远程主机公钥指纹'}</span>
            <div class={isMismatch ? 'fp-box danger' : 'fp-box warning'}>{prompt.fingerprint}</div>
          </div>

          <div style={{ fontSize: '11.5px', color: 'var(--sftp-text-muted)', wordBreak: 'break-all' }}>
            known_hosts 文件：{prompt.knownHostsPath}（记录键：{prompt.hostKeyTarget}）
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn" onClick={onCancel} disabled={busy}>
            {MSG.hostKey.cancel}
          </button>
          {isMismatch ? (
            <button
              type="button"
              class="btn btn-warning"
              onClick={() => onConfirm('replace')}
              disabled={busy}
            >
              {busy ? '处理中...' : MSG.hostKey.replaceAndReconnect}
            </button>
          ) : (
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => onConfirm('trust')}
              disabled={busy}
            >
              {busy ? '处理中...' : MSG.hostKey.trustAndConnect}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
