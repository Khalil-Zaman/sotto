import { encryptPush, maxPushBytes, vapidHeader } from '../crypto/push'
import { utf8 } from '../crypto/encoding'
import type { RoomEngine } from '../messaging/engine'
import { forwardPush } from '../network/push'
import { notifies } from '../pwa/notice'
import { addressee, type PushNotice, type PushPayload } from '../protocol/schema'
import type { StoredEvent } from '../storage/types'

export interface PushInfo { name: string; title?: string; skip: (pub: string) => boolean; calls?: (pub: string, id: string) => boolean }
type Waiting = { target: PushNotice; event: StoredEvent; timer?: ReturnType<typeof setTimeout> }

/**
 * Notifies members about our own messages once a relay holds them, so opening
 * the notification always finds the message.
 */
export class Pusher {
  private batch = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private waiting = new Set<Waiting>()

  constructor(private engine: RoomEngine, private origin: string, private subject: string,
    private info: () => PushInfo | Promise<PushInfo>, private timing = { batch: 250, online: 4000, retry: 5000 }) {}

  queued(id: string) {
    this.batch.add(id)
    this.timer ??= setTimeout(() => void this.flush(), document.visibilityState === 'visible' ? this.timing.batch : 0)
  }

  /** The app is going to the background: stop waiting and send now. */
  hurry() {
    if (this.timer) void this.flush()
    for (const w of [...this.waiting]) this.fire(w)
  }

  stop() {
    clearTimeout(this.timer)
    for (const w of this.waiting) clearTimeout(w.timer)
    this.waiting.clear()
  }

  private async flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    const ids = this.batch
    this.batch = new Set()
    const events = (await this.engine.events()).filter(e => ids.has(e.id) && !e.gone && e.inner && e.sealed &&
      notifies(e.inner)).sort((a, b) => b.seq - a.seq)
    const { skip, calls } = await this.info()
    const online = new Set(this.engine.status().online.map(p => p.pub))
    for (const target of this.engine.getRoom().pushTargets ?? []) {
      if (!target.sub || target.from === this.engine.localDevice.person || skip(target.from) ||
        !this.engine.isMember(target.from)) continue
      // Several at once, such as after being offline, make one buzz for the newest.
      const event = events.find(e => {
        const to = addressee(e.inner!)
        return (!to || to === target.from) && (calls?.(target.from, e.id) ?? true)
      })
      if (!event) continue
      const w: Waiting = { target, event }
      this.waiting.add(w)
      // Someone connected probably has it already. Give their device a moment to confirm.
      if (online.has(target.from) && document.visibilityState === 'visible')
        w.timer = setTimeout(() => this.fire(w), this.timing.online)
      else this.fire(w)
    }
  }

  private fire(w: Waiting) {
    clearTimeout(w.timer)
    if (!this.waiting.delete(w) || this.engine.reached(w.target.from, w.event.id)) return
    void this.send(w).catch(() => new Promise(resolve => setTimeout(resolve, this.timing.retry)).then(() => this.send(w)))
      .catch(() => console.warn('Notification not sent'))
  }

  private async send({ target, event }: Waiting) {
    const { name, title } = await this.info()
    const payload: PushPayload = { r: this.engine.roomId, n: name, e: event.sealed! }
    if (title) payload.t = title
    const k = await this.engine.keyFor(target.from)
    if (k) payload.k = k
    let bytes = utf8(JSON.stringify(payload))
    if (bytes.length > maxPushBytes) {
      delete payload.e
      bytes = utf8(JSON.stringify(payload))
    }
    const sub = target.sub!
    const status = await forwardPush(this.origin, sub.endpoint, await vapidHeader(sub, this.subject), await encryptPush(sub, bytes))
    if (status === 404 || status === 410) await this.engine.dropPushTarget(target)
    else if (status === 429 || status >= 500) throw Error('Push service busy')
    else if (status >= 400) console.warn('Notification refused', status)
  }
}
