import { fromB64u, toB64u } from '../crypto/encoding'
import { mailboxKeys, pack, signRelay, unpack, verifyRelay } from '../crypto/mail'
import { deriveRoomKeys } from '../crypto/room'
import { openEvent } from '../crypto/seal'
import type { RoomEngine } from '../messaging/engine'
import { Blossom } from '../network/blossom'
import { relay, media, provider } from './mailConfig'
import { exchange, mailKind } from '../network/relay'
import { isBundle, isMailPacket, LIMITS, type MailPacket, type RelayEvent, type SnapBody } from '../protocol/schema'
import type { StoredEvent } from '../storage/types'

const week = 7 * 86400000
const seconds = (time: number) => String(Math.floor(time / 1000))
type Post = { event: RelayEvent; until: number }

export class Mailbox {
  private cancel = new AbortController()
  private blossom = media ? new Blossom(media, this.cancel.signal) : undefined
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  private again = false
  private since = 0
  private rotation = 0
  private lastScan = -1
  private seen = new Set<string>()
  private failures = new Map<string, { count: number; retry: number }>()
  private posts = new Map<string, Post>()
  status = 'Connecting…'

  constructor(private engine: RoomEngine, private self: string, private notify: () => void) {
    engine.onOutgoing = this.wake
    this.wake()
  }

  stop() {
    this.engine.onOutgoing = undefined
    this.cancel.abort()
    clearTimeout(this.timer)
    this.posts.clear()
  }

  wake = () => {
    if (this.cancel.signal.aborted) return
    if (this.running) { this.again = true; return }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.run(), 200)
  }

  private async run() {
    this.running = true
    try {
      this.status = await this.sync() ? 'Connected' : 'Some transfers failed. Retrying…'
    } catch {
      this.status = 'Relay unavailable. Retrying…'
    } finally {
      this.running = false
      if (!this.cancel.signal.aborted) {
        this.notify()
        this.timer = setTimeout(() => void this.run(), this.again ? 200 : 30000)
        this.again = false
      }
    }
  }

  private async sync() {
    const room = this.engine.getRoom()
    if (!relay || !room.mailbox || room.mailbox.provider !== provider) return false
    const { tag, key } = await mailboxKeys(room.secret)
    const { encKey } = await deriveRoomKeys(room.secret)
    const now = Date.now()
    for (const [id, post] of this.posts) if (post.until <= now) this.posts.delete(id)
    // No new local sequence since the last successful flush. Avoid loading
    // every stored media chunk on idle polls.
    const events = this.lastScan === room.seq ? [] : await this.engine.events()
    const byId = new Map(events.map(e => [e.id, e]))
    const own = events.filter(e => e.from === this.self && e.sealed && e.type !== 'part').sort((a,b) => b.seq - a.seq)
    const bootstrap = ['profile', 'inbox'].map(type => own.find(e => e.type === type))
    const pending = own.filter(e => !e.queuedUntil && (e.seq > room.mailbox!.after || bootstrap.includes(e)) &&
      (this.blossom || e.type !== 'snap') && Math.min(e.exp ?? Infinity, e.ts + week) > Date.now())
    // Refresh long-lived identities when this device is active again.
    // Otherwise a new recipient could get a direct snap without its sender's inbox key.
    if (events.length && (pending.length || this.lastScan < 0)) {
      for (const e of bootstrap) {
        if (!e?.inner || e.ts + week > now) continue
        this.cancel.signal.throwIfAborted()
        await this.engine.publish(e.inner.type, e.inner.body)
      }
    }
    let ok = true
    // Cleanup must run even if the relay is unavailable.
    for (const job of (room.deletions ?? []).filter(job => job.until <= now).slice(0, 8)) {
      this.cancel.signal.throwIfAborted()
      try {
        if (job.until + week < now || await this.blossom?.remove(job)) await this.engine.trackDeletion(job, true)
      } catch { /* best effort, retry on the next poll */ }
    }
    const batch = new Map<string, Post>()
    // Give messages and receipts priority over media, and bound uploads per cycle.
    const queue = pending.reverse().filter(e => (this.failures.get(e.id)?.retry ?? 0) <= now)
    if (queue.length < pending.length) ok = false
    for (const [id, failure] of this.failures) if (failure.retry + week < now) this.failures.delete(id)
    if (queue.length) queue.push(...queue.splice(0, this.rotation % queue.length))
    const small = queue.filter(e => e.type !== 'snap').slice(0, 32)
    const selected = small.length && !this.rotation ? small :
      [...small, ...queue.filter(e => e.type === 'snap').slice(0, 2)]
    for (const e of selected) {
      this.cancel.signal.throwIfAborted()
      try {
        const post = this.posts.get(e.id) ?? await this.prepare(e, byId, tag, key)
        this.posts.set(e.id, post)
        batch.set(e.id, post)
        this.failures.delete(e.id)
      } catch {
        const count = (this.failures.get(e.id)?.count ?? 0) + 1
        this.failures.set(e.id, { count, retry: Date.now() + Math.min(3600000, 15000 * 2 ** count) })
        ok = false
      }
    }
    const { incoming, accepted, complete } = await exchange(relay, tag,
      [...batch.values()].map(p => p.event), this.cancel.signal, this.since)
    if (!complete) ok = false
    for (const [id, post] of batch) {
      this.cancel.signal.throwIfAborted()
      if (!accepted.has(post.event.id)) { ok = false; continue }
      await this.engine.markQueued(id, post.until)
      this.posts.delete(id)
    }
    if (ok && pending.length === selected.length) this.lastScan = room.seq
    this.rotation = ok ? 0 : this.rotation + 1
    if (queue.length > selected.length && accepted.size) this.again = true
    let downloads = 0
    const deadline = Date.now() + 12000
    for (const event of incoming) {
      this.cancel.signal.throwIfAborted()
      if (this.seen.has(event.id)) continue
      try {
        const downloaded = await this.receive(event, tag, key, encKey)
        if (downloaded) downloads++
        if (this.seen.size >= 2000) this.seen.clear()
        this.seen.add(event.id)
        if (downloads >= 8 || Date.now() > deadline) {
          this.again = true
          return ok
        }
      } catch {
        ok = false
        if (Date.now() > deadline) break
      }
    }
    // Keep a short overlap for clock skew. Retry failed downloads on the next poll.
    if (ok) this.since = Math.max(0, Math.floor(now / 1000) - 60)
    return ok
  }

  private async prepare(e: StoredEvent, byId: Map<string, StoredEvent>, tag: string, key: Uint8Array) {
    const until = Math.min(e.exp ?? Infinity, e.ts + week)
    const packet: MailPacket = { v: 1, until, event: e.sealed! }
    if (e.type === 'snap') {
      const parts = (e.inner!.body as SnapBody).parts.map(id => {
        const part = byId.get(id)
        if (!part?.sealed || part.type !== 'part' || part.from !== this.self) throw Error('Missing part')
        return part.sealed
      })
      packet.file = await this.blossom!.upload(parts, until, job => this.engine.trackDeletion(job))
    }
    const event = await signRelay(mailKind, [['t', tag], ['expiration', seconds(until)]], toB64u(await pack(packet, key)))
    return { event, until }
  }

  private async receive(e: RelayEvent, tag: string, key: Uint8Array, encKey: CryptoKey) {
    if (e.kind !== mailKind || e.tags[0]?.[0] !== 't' || e.tags[0][1] !== tag ||
        e.tags[1]?.[0] !== 'expiration' || Number(e.tags[1][1]) * 1000 <= Date.now() || !await verifyRelay(e)) return
    const packet = await unpack(fromB64u(e.content), key)
    if (!isMailPacket(packet) || seconds(packet.until) !== e.tags[1][1] || packet.until <= Date.now()) return
    const { event, file } = packet
    const room = this.engine.getRoom()
    const opened = await openEvent(event, encKey, room.id)
    if (!opened.ok || opened.inner.from === this.self) return
    const inner = opened.inner
    if (inner.ts > Date.now() + LIMITS.futureSkewMs || packet.until > Math.min(inner.exp ?? Infinity, inner.ts + week) || inner.type === 'part') return
    this.cancel.signal.throwIfAborted()
    if (inner.type === 'snap') {
      if (!file || !this.blossom) return
      const ids = (inner.body as SnapBody).parts
      if ((await Promise.all(ids.map(id => this.engine.hasEvent(id)))).every(Boolean)) {
        await this.engine.receiveMail([event])
        return
      }
      const parts = await this.blossom.download(file)
      if (!isBundle(parts, ids, room.id) || packet.until <= Date.now()) return
      this.cancel.signal.throwIfAborted()
      await this.engine.receiveMail([...parts, event])
      return true
    } else if (!file) await this.engine.receiveMail([event])
  }
}
