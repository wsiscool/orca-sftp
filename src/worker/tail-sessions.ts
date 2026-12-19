import crypto from 'node:crypto'

interface TailSessionRecord {
  hostId: string | null
  stopFn: () => void
}

/**
 * 管理活动中的本地/远程 tail -f 日志追踪会话，确保窗口关闭或断开主机时可靠释放资源。
 */
export class TailSessions {
  private readonly sessions = new Map<string, TailSessionRecord>()

  register(hostId: string | null, stopFn: () => void): string {
    const sessionId = crypto.randomUUID()
    this.sessions.set(sessionId, { hostId, stopFn })
    return sessionId
  }

  stop(sessionId: string): boolean {
    const record = this.sessions.get(sessionId)
    if (!record) return false
    this.sessions.delete(sessionId)
    try {
      record.stopFn()
    } catch {
      // 忽略关闭过程中的次生异常
    }
    return true
  }

  stopByHost(hostId: string): void {
    const toStop: string[] = []
    for (const [id, rec] of this.sessions.entries()) {
      if (rec.hostId === hostId) {
        toStop.push(id)
      }
    }
    for (const id of toStop) {
      this.stop(id)
    }
  }

  stopAll(): void {
    const ids = Array.from(this.sessions.keys())
    for (const id of ids) {
      this.stop(id)
    }
  }
}
