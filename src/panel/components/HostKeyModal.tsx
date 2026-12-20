import type { HostKeyPrompt } from '../../shared/types.ts'
import { useMessages } from '../i18n.tsx'

export interface HostKeyModalProps {
  prompt: HostKeyPrompt
  busy: boolean
  onConfirm: (mode: 'trust' | 'replace') => void
  onCancel: () => void
}

export function HostKeyModal({ prompt, busy, onConfirm, onCancel }: HostKeyModalProps) {
  const msg = useMessages()
  const isMismatch = prompt.kind === 'mismatch'

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-header">
          <h3 class="modal-title" style={{ color: isMismatch ? 'var(--sftp-danger)' : 'var(--sftp-warning)' }}>
            {isMismatch ? msg.hostKey.mismatchTitle : msg.hostKey.unknownTitle}
          </h3>
          <button type="button" class="btn btn-ghost btn-icon" onClick={onCancel} disabled={busy} title={msg.common.close}>
            ✕
          </button>
        </div>

        <div class="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ fontSize: '12.5px', lineHeight: 1.55 }}>
            {isMismatch ? msg.hostKey.mismatchDesc : msg.hostKey.unknownDesc}
          </div>

          <div class="form-field">
            <span class="form-label">{msg.hostKey.targetHostLabel}</span>
            <div class="fp-box">
              {prompt.hostName} ({prompt.hostname}:{prompt.port}) · {prompt.algorithm}
            </div>
          </div>

          {isMismatch && prompt.previousFingerprint && (
            <div class="form-field">
              <span class="form-label">{msg.hostKey.previousFingerprintLabel}</span>
              <div class="fp-box">{prompt.previousFingerprint}</div>
            </div>
          )}

          <div class="form-field">
            <span class="form-label">
              {isMismatch ? msg.hostKey.newFingerprintLabel : msg.hostKey.remoteFingerprintLabel}
            </span>
            <div class={isMismatch ? 'fp-box danger' : 'fp-box warning'}>{prompt.fingerprint}</div>
          </div>

          <div style={{ fontSize: '11.5px', color: 'var(--sftp-text-muted)', wordBreak: 'break-all' }}>
            {msg.hostKey.knownHostsInfo(prompt.knownHostsPath, prompt.hostKeyTarget)}
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn" onClick={onCancel} disabled={busy}>
            {msg.hostKey.cancel}
          </button>
          {isMismatch ? (
            <button
              type="button"
              class="btn btn-warning"
              onClick={() => onConfirm('replace')}
              disabled={busy}
            >
              {busy ? msg.common.processing : msg.hostKey.replaceAndReconnect}
            </button>
          ) : (
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => onConfirm('trust')}
              disabled={busy}
            >
              {busy ? msg.common.processing : msg.hostKey.trustAndConnect}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
