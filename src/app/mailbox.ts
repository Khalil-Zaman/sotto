import { fromB64u, toB64u } from '../crypto/encoding'
import { mailboxKeys, pack, signRelay, unpack, verifyRelay } from '../crypto/mail'
import { roomIdFromSecret } from '../crypto/room'
import { signClaim, verifyClaim } from '../crypto/handover'
import { signNotice, verifyNotice } from '../crypto/push'
import type { RoomEngine } from '../messaging/engine'
import { Blossom } from '../network/blossom'
import { relays, media, provider } from './mailConfig'
import { exchange, mailKind } from '../network/relay'
import { isBundle, isClaimPacket, isMailPacket, isPushPacket, type AdminBody, type ClaimPacket, LIMITS, type MailPacket, type PushPacket, type PushSub, type RelayEvent, type SnapBody } from '../protocol/schema'
import type { SelfRecord, StoredEvent } from '../storage/types'

const week = 7 * 86400000
/** Admin changes, likewise, for people who have been away. */
const noticeEvery = 2 * 86400000
/** Our notification address, refreshed well before relays drop it. */
const announceEvery = 2 * 86400000
const seconds = (time: number) => String(Math.floor(time / 1000))
type Post = {
  content: string
  until: number
  event?: RelayEvent
  /** relays that don't have it yet */
  waiting: Set<string>
  /** at least one relay has it, so the message shows as queued */
  queued: boolean
  refused: number
  accepted: () => Promise<void>
}
type Link = { url: string; since: number; failed: number; retry: number }

class MediaError extends Error {}

export class Mailbox {
  private cancel = new AbortController()
  private blossom = media.length ? new Blossom(media, this.cancel.signal) : undefined
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  private again = false
  private urgent = false
  // Packets live at most a week, so nothing older is worth asking for.
  private links: Link[] = relays.map(url => ({ url, since: Math.floor((Date.now() - week) / 1000) - 86400, failed: 0, retry: 0 }))
  private rotation = 0
  private lastScan = -1
  private seen = new Set<string>()
  private failures = new Map<string, { count: number; retry: number }>()
  private posts = new Map<string, Post>()
  status = 'Connecting…'
  /** Everything waiting at this address has been read at least once. */
  complete = false
  private waiting = new Set<(ok: boolean) => void>()

  constructor(private engine: RoomEngine, private self: string, private notify: () => void,
    private hooks: { self?: () => SelfRecord; push?: () => PushSub | undefined; queued?: (id: string) => void
      checked?: () => void; moved?: (ts: number) => void
      /** Whether everything at this chat's earlier addresses has been read too. */
      settled?: () => boolean } = {},
    /**
     * An earlier key of this chat. People who were away still read and write at
     * its address, so for a while we leave the change there and collect what they sent.
     */
    private old?: string) {
    if (!old) engine.onOutgoing = this.wake
    this.wake()
  }

  stop() {
    if (!this.old) this.engine.onOutgoing = undefined
    this.cancel.abort()
    clearTimeout(this.timer)
    this.posts.clear()
    for (const done of [...this.waiting]) done(true) // the key changed, so there is a newer mailbox
  }

  /** Back in the foreground or online: earlier failures say nothing about now. */
  resume() {
    for (const link of this.links) link.retry = link.failed = 0
    this.wake()
  }

  wake = () => {
    if (this.cancel.signal.aborted) return
    if (this.running) { this.again = true; return }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.go(), 200)
  }

  private go() {
    this.current = this.run()
  }

  /** Read everything that's there now. False if no relay answers in time. */
  latest(timeout = 8000) {
    return new Promise<boolean>(resolve => {
      const done = (ok: boolean) => {
        clearTimeout(timer)
        this.waiting.delete(done)
        resolve(ok)
      }
      const timer = setTimeout(() => done(false), timeout)
      // One already running may have asked before the newest arrived.
      if (this.running) void this.current?.then(() => {
        if (this.cancel.signal.aborted) return done(true)
        this.waiting.add(done)
        this.resume()
      })
      else {
        this.waiting.add(done)
        this.resume()
      }
    })
  }
  private current?: Promise<void>

  /** Early on, people who haven't heard are still writing to the old address. Later it only needs the change left there. */
  private quiet() {
    return (this.engine.getRoom().changed ?? 0) + week + 86400000 > Date.now() ? 60000 : 3600000
  }

  /** The app is closing: upload what was just written now, while there is still time. */
  hurry() {
    if (this.cancel.signal.aborted || this.old || this.lastScan === this.engine.getRoom().seq) return
    if (this.running) {
      this.again = this.urgent = true
      return
    }
    clearTimeout(this.timer)
    this.go()
  }

  private async run() {
    this.running = true
    this.heard = false
    try {
      this.status = await this.sync() ? 'Connected' : 'Some transfers failed. Retrying…'
    } catch {
      this.status = 'Relay unavailable. Retrying…'
    } finally {
      this.running = false
      this.hooks.checked?.()
      if (this.heard) for (const done of [...this.waiting]) done(true)
      if (!this.cancel.signal.aborted) {
        this.notify()
        this.timer = setTimeout(() => this.go(), this.urgent ? 0 : this.again ? 200 : this.old && !this.engine.recovering ? this.quiet() : 30000)
        this.again = this.urgent = false
      }
    }
  }

  private async sync() {
    const room = this.engine.getRoom()
    if (!relays.length || !room.mailbox || room.mailbox.provider !== provider) return false
    const secret = this.old ?? room.secret
    const { tag, key } = await mailboxKeys(secret)
    const now = Date.now()
    for (const [id, post] of this.posts) if (post.until <= now) this.posts.delete(id)
    await this.passOn(await roomIdFromSecret(secret), key, now)
    if (this.old) {
      const results = await this.visitAll(this.links.filter(l => l.retry <= now), tag, key, now)
      this.noteRead(results)
      return results.some(r => r?.clean)
    }
    // No new local sequence since the last successful flush. Avoid loading
    // every stored media chunk on idle polls.
    const events = this.lastScan === room.seq ? [] : await this.engine.events()
    const byId = new Map(events.map(e => [e.id, e]))
    const own = events.filter(e => e.from === this.self && e.sealed && e.type !== 'part').sort((a,b) => b.seq - a.seq)
    const bootstrap = ['profile', 'inbox'].map(type => own.find(e => e.type === type))
    const pending = own.filter(e => !e.queuedUntil && (e.seq > room.mailbox!.after || bootstrap.includes(e)) &&
      (this.blossom || e.type !== 'snap') && Math.min(e.exp ?? Infinity, e.ts + week) > Date.now())
    // Only the engine can renew an inbox. Reposting an old public key with a
    // fresh timestamp would make an expired key look usable to new members.
    const profile = bootstrap.find(e => e?.type === 'profile')
    if (!this.engine.recovering && profile && profile.ts + week <= now && (pending.length || this.lastScan < 0)) {
      this.cancel.signal.throwIfAborted()
      await this.engine.publishProfile()
    }
    let ok = true
    // Cleanup must run even if the relay is unavailable.
    for (const job of (room.deletions ?? []).filter(job => job.until <= now).slice(0, 8)) {
      this.cancel.signal.throwIfAborted()
      try {
        if (job.until + week < now || await this.blossom?.remove(job)) await this.engine.trackDeletion(job, true)
      } catch { /* best effort, retry on the next poll */ }
    }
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
      if (this.posts.has(e.id)) continue
      try {
        this.posts.set(e.id, await this.prepare(e, byId, key))
        this.failures.delete(e.id)
      } catch {
        const count = (this.failures.get(e.id)?.count ?? 0) + 1
        this.failures.set(e.id, { count, retry: Date.now() + Math.min(3600000, 15000 * 2 ** count) })
        ok = false
      }
    }
    await this.announce(key, now)
    // A packet keeps its place until every relay has it, but one that is
    // already queued somewhere may be dropped to bound memory.
    for (const [id, post] of this.posts) {
      if (this.posts.size <= 200) break
      if (post.queued) this.posts.delete(id)
    }
    // Rest failing relays while another works, so they can't slow each cycle.
    const ready = this.links.filter(l => l.retry <= now)
    const links = ready.length ? ready : this.links
    const results = await this.visitAll(links, tag, key, now)
    if (results.every(r => !r)) {
      this.rotation++
      throw Error('Relay unavailable')
    }
    this.noteRead(results)
    if (this.heard) this.engine.heard()
    if (!results.some(r => r?.clean)) ok = false
    // Continuing from another copy: the relays have told us everything it sent.
    // Someone else's photo that won't download doesn't matter here.
    if (this.engine.recovering && room.handoverAt && this.complete && (this.hooks.settled?.() ?? true)) {
      this.cancel.signal.throwIfAborted()
      // Relays drop messages after a week, so leave room for ones we can't see.
      await this.engine.finishRecovery(room.handoverAt < now - week + 86400000 ? 100_000 : 0)
      this.again = true
      return true
    }
    // The post is gone once every relay has it, and marked once any relay does.
    if (selected.some(e => this.posts.get(e.id)?.queued === false)) ok = false
    if (ok && pending.length === selected.length) this.lastScan = room.seq
    this.rotation = ok ? 0 : this.rotation + 1
    if (queue.length > selected.length && results.some(r => r?.sent)) this.again = true
    return ok
  }

  private heard = false
  private noteRead(results: ({ read: boolean; paused: boolean } | undefined)[]) {
    this.heard = results.some(r => r?.read) && !results.some(r => r?.paused)
    if (this.heard) this.complete = true
  }

  /** Send whatever each relay is waiting for, and read what's new. */
  private async visitAll(links: Link[], tag: string, key: Uint8Array, now: number) {
    // Readers ask for packets by signing time. Sign again before a late retry,
    // or anyone who polled in between would never request it. Sign once here,
    // not per relay, so every relay holds the same packet.
    for (const post of this.posts.values()) {
      if (links.some(l => post.waiting.has(l.url)) && (!post.event || post.event.created_at < now / 1000 - 30))
        post.event = await signRelay(mailKind, [['t', tag], ['expiration', seconds(post.until)]], post.content)
    }
    return Promise.all(links.map(async link => {
      try {
        const done = await this.visit(link, tag, key, now)
        link.failed = 0
        link.retry = 0
        return done
      } catch {
        this.cancel.signal.throwIfAborted()
        link.retry = now + Math.min(900000, 30000 * 2 ** link.failed++)
        return undefined
      }
    }))
  }

  /** One session with one relay. Throws if it was unreachable. */
  private async visit(link: Link, tag: string, key: Uint8Array, now: number) {
    const outgoing = [...this.posts].filter(([, p]) => p.waiting.has(link.url)).slice(0, 40)
    const events = outgoing.map(([, p]) => p.event!)
    const { incoming, accepted, complete } = await exchange(link.url, tag, events, this.cancel.signal, link.since)
    for (const [i, [id, post]] of outgoing.entries()) {
      this.cancel.signal.throwIfAborted()
      if (accepted.has(events[i]!.id)) {
        post.waiting.delete(link.url)
        if (!post.queued) {
          post.queued = true
          await post.accepted()
        }
      } else post.refused++
      // Stop offering a packet one relay keeps refusing once another holds it.
      if (!post.waiting.size || (post.queued && post.refused >= 5)) this.posts.delete(id)
    }
    let clean = complete
    let read = complete
    let paused = false
    let downloads = 0
    const deadline = Date.now() + 12000
    for (const event of incoming) {
      this.cancel.signal.throwIfAborted()
      if (this.seen.has(event.id)) continue
      if (downloads >= 8 || Date.now() > deadline) {
        this.again = paused = true
        break
      }
      // Claim it first: the same packet arrives from the other relays too.
      if (this.seen.size >= 10000) this.seen.clear()
      this.seen.add(event.id)
      try {
        if (await this.receive(event, tag, key)) downloads++
      } catch (error) {
        this.seen.delete(event.id)
        clean = false
        if (!(error instanceof MediaError)) read = false
      }
    }
    // Overlap allows for clock differences between phones. Until everything
    // is read, ask for the same range again.
    if (clean && !paused) link.since = Math.max(link.since, Math.floor(now / 1000) - 600)
    return { clean, read, paused, sent: accepted.size > 0 }
  }

  /**
   * Admin changes only reach relays once each, and are dropped after a week.
   * Leave them again now and then, so someone away for longer, or new here,
   * still finds out who is in the chat and what its key is. Anyone can: they are
   * signed, and only this chat can read them. Seeing them there counts as done.
   */
  private async passOn(topic: string, key: Uint8Array, now: number) {
    const room = this.engine.getRoom()
    if ((!room.changed && !this.old) || (room.noticed?.[topic] ?? 0) + noticeEvery > now) return
    for (const e of await this.engine.adminEvents()) {
      const id = 'admin ' + e.id
      if (this.posts.has(id)) continue
      const packet: MailPacket = { v: 1, until: now + week, event: e.sealed! }
      this.posts.set(id, { content: toB64u(await pack(packet, key)), until: packet.until, waiting: new Set(relays), queued: false, refused: 0,
        accepted: () => this.engine.markNoticed(topic, now) })
    }
  }

  /** Tell the room where to notify us, or that we've stopped. */
  private async announce(key: Uint8Array, now: number) {
    const self = this.hooks.self?.()
    if (!self) return
    const until = now + week
    if (self.claim && !this.posts.has('claim') && (this.engine.getRoom().claimSent ?? 0) + announceEvery <= now) {
      const packet: ClaimPacket = { v: 1, until, active: signClaim(self.identity, this.engine.roomId, self.claim.id, self.claim.ts) }
      this.posts.set('claim', { content: toB64u(await pack(packet, key)), until, waiting: new Set(relays), queued: false, refused: 0,
        accepted: () => this.engine.markClaimSent(now) })
    }
    if (this.posts.has('push')) return
    const sub = this.withdrawn ? undefined : this.hooks.push?.()
    const endpoint = sub?.endpoint ?? ''
    const sent = this.engine.getRoom().pushSent
    if ((sent?.endpoint ?? '') === endpoint && (!sub || sent!.ts + announceEvery > now)) return
    const packet: PushPacket = { v: 1, until, push: signNotice(self.identity, this.engine.roomId, sub ?? null, now) }
    this.posts.set('push', { content: toB64u(await pack(packet, key)), until, waiting: new Set(relays), queued: false, refused: 0,
      accepted: () => this.engine.markPushSent(endpoint, now) })
  }

  private withdrawn = false
  /** Leaving: ask members to stop notifying us here. Best effort, and brief. */
  async withdraw() {
    if (!this.engine.getRoom().pushSent?.endpoint) return
    this.withdrawn = true
    this.posts.delete('push')
    const deadline = Date.now() + 3000
    while (this.engine.getRoom().pushSent?.endpoint && Date.now() < deadline) {
      this.wake()
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }

  /** The notification address changed, so replace one still on its way. */
  repush() {
    this.posts.delete('push')
    this.wake()
  }

  private async prepare(e: StoredEvent, byId: Map<string, StoredEvent>, key: Uint8Array): Promise<Post> {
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
    return { content: toB64u(await pack(packet, key)), until, waiting: new Set(relays), queued: false, refused: 0,
      accepted: async () => {
        await this.engine.markQueued(e.id, until)
        this.hooks.queued?.(e.id)
      } }
  }

  private async receive(e: RelayEvent, tag: string, key: Uint8Array) {
    if (e.kind !== mailKind || e.tags[0]?.[0] !== 't' || e.tags[0][1] !== tag ||
        e.tags[1]?.[0] !== 'expiration' || Number(e.tags[1][1]) * 1000 <= Date.now()) return
    let packet: unknown
    try {
      if (!await verifyRelay(e)) return
      packet = await unpack(fromB64u(e.content), key)
    } catch { return } // anyone can leave junk here, and it must not look like a failed read
    if (isClaimPacket(packet)) {
      const { active } = packet
      const mine = this.hooks.self?.().claim
      if (active.from === this.self && active.id !== mine?.id && active.ts > (mine?.ts ?? 0) &&
          active.ts <= Date.now() + LIMITS.futureSkewMs && verifyClaim(this.engine.roomId, active)) this.hooks.moved?.(active.ts)
      return
    }
    if (this.old && !isMailPacket(packet)) return
    if (isPushPacket(packet)) {
      const { push } = packet
      if (push.from !== this.self && push.ts <= Date.now() + LIMITS.futureSkewMs && verifyNotice(this.engine.roomId, push))
        await this.engine.savePushTarget(push)
      return
    }
    if (!isMailPacket(packet) || seconds(packet.until) !== e.tags[1][1] || packet.until <= Date.now()) return
    const { event, file } = packet
    const room = this.engine.getRoom()
    const opened = await this.engine.open(event)
    if (!opened.ok) return
    if (opened.inner.type === 'admin') {
      const body = opened.inner.body as AdminBody
      const topic = await roomIdFromSecret(this.old ?? room.secret)
      if (this.old ? body.op === 'key' && body.base === topic : packet.until > opened.inner.ts + week)
        await this.engine.markNoticed(topic, Math.min(packet.until - week, Date.now()))
    }
    // Someone removed can still write at the old address.
    if (this.old && this.engine.isBarred(opened.inner.from)) return
    if (opened.inner.from === this.self && !this.engine.recovering) return
    const inner = opened.inner
    if (inner.ts > Date.now() + LIMITS.futureSkewMs || (inner.type !== 'admin' &&
        packet.until > Math.min(inner.exp ?? Infinity, inner.ts + week)) || inner.type === 'part') return
    this.cancel.signal.throwIfAborted()
    if (inner.from === this.self) await this.engine.noteOwn(inner.seq, inner.lamport)
    if (inner.type === 'snap') {
      if (!file || !this.blossom) return
      const ids = (inner.body as SnapBody).parts
      if ((await Promise.all(ids.map(id => this.engine.hasEvent(id)))).every(Boolean)) {
        await this.engine.receiveMail([event])
        return
      }
      const parts = await this.blossom.download(file).catch(() => { throw new MediaError() })
      if (!isBundle(parts, ids, room.id) || packet.until <= Date.now()) return
      this.cancel.signal.throwIfAborted()
      await this.engine.receiveMail([...parts, event])
      return true
    } else if (!file) await this.engine.receiveMail([event])
  }
}
