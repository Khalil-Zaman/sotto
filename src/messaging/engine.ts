/**
 * RoomEngine: one conversation's messaging core.
 *
 * Responsibilities
 *  - create, sign, encrypt and persist outgoing events (persist BEFORE send)
 *  - validate, decrypt, verify, de-duplicate and persist incoming events
 *  - store-and-forward sync with every connected peer (see sync.ts)
 *  - acks (drive 'sent'), receipts (drive 'delivered'/'read'), presence, typing
 *  - expiry and bounded storage (tombstones)
 *  - reconnect with backoff + jitter when no peers are reachable
 *
 * It knows nothing about the UI or about Trystero: it talks to a Store and a
 * RoomTransport, which is what makes it testable with in-memory fakes.
 */
import {
  decryptDirect, decryptLegacy, encryptDirect, INBOX_KEEP_MS, INBOX_ROTATE_MS, legacyInboxKey, newInboxKey, type InboxKey,
} from '../crypto/direct'
import { openBox, sealBox } from '../crypto/box'
import { fromB64u, fromUtf8, toB64u, utf8 } from '../crypto/encoding'
import { deviceHello, verifyDeviceHello, localDevice, type DeviceIdentity } from '../crypto/devices'
import type { Identity } from '../crypto/identity'
import { deriveRoomKeys, isRoomSecret, newRoomSecret, roomIdFromSecret, type RoomKeys } from '../crypto/room'
import { openEvent, sealEvent, signHello, verifyHello } from '../crypto/seal'
import {
  SNAP_LIFETIME_MS,
  isSealedEvent,
  LIMITS,
  parseFrame,
  versionFor,
  type AdminBody,
  type PushNotice,
  type BodyByType,
  type EventType,
  type DeviceHello,
  type Frame,
  type InnerEvent,
  type SealedEvent,
  type Summary,
} from '../protocol/schema'
import type { RoomTransport, TransportFactory, TransportIssue } from '../network/transport'
import type { OpenedDirect, RoomRecord, SelfRecord, Store, StoredEvent } from '../storage/types'
import { accessOf, barred, byOrder, creatorOf, lets, mustRepeat, type RoomAccess } from './admin'
import { Backoff } from './backoff'
import { seedShare } from './cards'
import { buildSummary, chunk, missingFrom } from './sync'

export interface EngineDeps {
  store: Store
  /** Current identity/profile/settings (read on every use so edits apply live). */
  getSelf: () => SelfRecord
  transports: TransportFactory
  /** Our own newest profile in this room, found while continuing from another copy. */
  adoptProfile?: (profile: BodyByType['profile'], ts: number) => Promise<void>
  /** Sending waits for this, so a paused copy can find out before it reuses a number. */
  ready?: () => Promise<void> | undefined
  now?: () => number
  random?: () => number
  /** Interval for periodic sync, expiry and reconnect checks. */
  tickMs?: number
  /** Debounce for batching delivery receipts. */
  receiptDelayMs?: number
  /** How long to keep talking on the old connection after the key changes, so the change gets passed on. */
  settleMs?: number
  /** How long to leave it to the admin who started a change before finishing it for them. */
  lateMs?: number
}

export interface PresencePeer {
  pub: string
  peerIds: string[]
  typing: boolean
}

export interface EngineStatus {
  /** Signed device-identity capability. Absence is never treated as support. */
  deviceSupport: ReadonlySet<string>
  unidentifiedPeers: number
  /** a restored identity is catching up and can't send yet */
  recovering: boolean
  /** transport joined (relays reachable or at least attempted) */
  joined: boolean
  /** transport-level peers connected (verified or not) */
  peerCount: number
  /** verified identities currently online, excluding ourselves */
  online: PresencePeer[]
  /** receiving a sync batch from at least one peer */
  syncing: boolean
  /** own events not yet stored by any peer */
  pendingCount: number
  lastIssue?: TransportIssue
}

export interface EngineStats {
  received: number
  stored: number
  duplicates: number
  rejected: Record<string, number>
  forwarded: number
}

type Listener = () => void

const OUT = 'You’re no longer in this chat.'
const RECOVERING = 'Your identity was restored. You can send once another member is online.'

export class RoomEngine {
  readonly roomId: string
  private room: RoomRecord
  private transport: RoomTransport | null = null
  private joining: Promise<void> | null = null
  private running = false
  private listeners = new Set<Listener>()
  private chain: Promise<unknown> = Promise.resolve()
  private tick: ReturnType<typeof setInterval> | null = null
  private receiptTimer: ReturnType<typeof setTimeout> | null = null
  private backoff: Backoff
  private nextReconnectAt = 0
  private lastJoinAt = 0

  private ownHello?: DeviceHello
  private capablePeers = new Set<string>()
  private v2Peers = new Set<string>()
  private peerPub = new Map<string, string>()
  /** transport peer id -> ids that peer is known to hold */
  private peerHas = new Map<string, Set<string>>()
  /** public key -> typing expiry time */
  private typingUntil = new Map<string, number>()
  /** transport peer ids currently streaming a sync batch to us */
  private syncingFrom = new Map<string, number>()
  private lastTypingSent = 0
  private lastIssue: TransportIssue | undefined

  /** ids of other people's chat events we've already receipted */
  private receiptedDelivered = new Set<string>()
  private receiptedRead = new Set<string>()
  private pendingDelivered = new Set<string>()
  private pendingCount = 0

  /** Event batches still being stored, so recovery can wait for them. */
  private ingesting = new Set<Promise<void>>()
  /** Peers that told us, on this connection, which of our events they hold. */
  private summarised = new Set<string>()
  private recoveryMark = new Map<string, number>()

  readonly stats: EngineStats = { received: 0, stored: 0, duplicates: 0, rejected: {}, forwarded: 0 }

  private constructor(
    private deps: EngineDeps,
    room: RoomRecord,
    private keys: RoomKeys
  ) {
    this.room = room
    this.roomId = room.id
    this.backoff = new Backoff(2000, 120_000, deps.random ?? Math.random)
  }

  static async open(deps: EngineDeps, room: RoomRecord): Promise<RoomEngine> {
    const keys = await deriveRoomKeys(room.secret)
    if (keys.roomId !== room.id && !room.keys && !room.start) throw new Error('room id does not match its secret')
    const engine = new RoomEngine(deps, room, keys)
    for (const secret of room.keys ?? []) engine.oldKeys.unshift(await deriveRoomKeys(secret))
    // Never leak a linked signer into a room as an independent legacy member.
    // Linked traffic stays disabled until admission and revocation ship together.
    if (engine.localDevice.role !== 'primary') throw Error('Linked devices cannot join rooms yet.')
    await engine.loadLocalState()
    const events = await engine.events()
    // Chats from before there were admins: settle who made it while nobody has a reason to lie about it.
    if (!room.creator && events.some(e => e.from !== engine.identity.publicKey))
      await engine.updateRoom({ creator: creatorOf(room, events, engine.identity.publicKey) })
    await engine.follow()
    return engine
  }

  // ------------------------------------------------------------- lifecycle

  private now() {
    return (this.deps.now ?? Date.now)()
  }
  get localDevice(): DeviceIdentity {
    return localDevice(this.deps.getSelf())
  }

  get recovering(): boolean {
    return this.room.recovering === 'syncing' || this.yielded
  }
  private yielded = false
  /** Another copy of this identity is active. Send nothing more, not even while stopping. */
  yield() {
    this.yielded = true
  }

  /** Removed from the chat. What's here stays readable; nothing is sent or fetched. */
  get out(): boolean {
    return this.room.out !== undefined
  }

  private get identity(): Identity {
    return this.deps.getSelf().identity
  }

  async start(): Promise<void> {
    if (this.running) return
    this.running = true
    this.closed = false
    await this.expireAndPrune()
    if (!this.out) {
      await this.ensureProfilePublished()
      await this.afterChange().catch(() => undefined) // whatever it says, stay connected
      await this.join()
    }
    this.tick = setInterval(() => void this.onTick().catch(() => undefined), this.deps.tickMs ?? 15_000)
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.tick) clearInterval(this.tick)
    if (this.receiptTimer) clearTimeout(this.receiptTimer)
    if (this.moveTimer) clearTimeout(this.moveTimer)
    if (this.finishTimer) clearTimeout(this.finishTimer)
    if (this.leaveTimer) clearTimeout(this.leaveTimer)
    this.leaveTimer = null
    this.tick = this.receiptTimer = this.moveTimer = null
    await this.flushReceipts()
    await this.leaveTransport()
    await this.chain.catch(() => undefined)
    this.closed = true
    this.emit()
  }
  /** Stopped for good: the rest of a batch still arriving must not overwrite what a newer engine stores. */
  private closed = false

  /** Call when the app returns to the foreground or the network comes back. */
  resume(): void {
    if (!this.running || this.out) return
    if (this.transport && this.transport.peers().length > 0) {
      this.sendSummary()
      return
    }
    this.backoff.reset()
    if (this.now() - this.lastJoinAt > 3000) void this.rejoin()
  }

  private async join() {
    if (!this.running || this.transport || this.out) return
    this.joining ??= (async () => {
      this.lastJoinAt = this.now()
      try {
        const t = await this.deps.transports.join({ roomId: this.keys.roomId, password: this.keys.signalPassword })
        if (!this.running) {
          await t.leave()
          return
        }
        this.transport = t
        t.onFrame((frame, from) => void this.onFrame(frame, from))
        t.onPeerJoin((peer) => this.onPeerJoin(peer))
        t.onPeerLeave((peer) => this.onPeerLeave(peer))
        t.onIssue((issue) => {
          this.lastIssue = issue
          this.emit()
        })
        for (const peer of t.peers()) this.onPeerJoin(peer)
      } catch (err) {
        this.lastIssue = { code: 'other', message: err instanceof Error ? err.message : String(err) }
      } finally {
        this.joining = null
        this.nextReconnectAt = this.now() + this.backoff.next()
        this.emit()
      }
    })()
    return this.joining
  }

  private async leaveTransport() {
    const t = this.transport
    this.transport = null
    this.v2Peers.clear()
    this.ownHello = undefined
    this.capablePeers.clear()
    this.peerPub.clear()
    this.peerHas.clear()
    this.typingUntil.clear()
    this.syncingFrom.clear()
    this.summarised.clear()
    this.recoveryMark.clear()
    if (t) await t.leave().catch(() => undefined)
  }

  private async rejoin() {
    await this.leaveTransport()
    await this.join()
  }

  private async onTick() {
    if (!this.running) return
    await this.expireAndPrune()
    if (this.out) return
    if (!this.recovering) await this.ensureInboxPublished(await this.rotateInbox())
    await this.afterChange().catch(() => undefined)
    const peers = this.transport?.peers() ?? []
    if (peers.length > 0) {
      this.sendSummary()
      await this.resendPending()
    } else if (!this.joining && this.now() >= this.nextReconnectAt) {
      await this.rejoin()
    }
    // drop stale typing and sync flags
    const now = this.now()
    for (const [pub, until] of this.typingUntil) if (until < now) this.typingUntil.delete(pub)
    for (const [peer, since] of this.syncingFrom) if (now - since > 30_000) this.syncingFrom.delete(peer)
    this.emit()
  }

  // --------------------------------------------------------- subscriptions

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit() {
    for (const l of this.listeners) l()
  }

  getRoom(): RoomRecord {
    return this.room
  }

  status(): EngineStatus {
    const self = this.localDevice.person
    const byPub = new Map<string, string[]>()
    for (const [peer, pub] of this.peerPub) {
      if (pub === self) continue
      const list = byPub.get(pub)
      if (list) list.push(peer)
      else byPub.set(pub, [peer])
    }
    const now = this.now()
    // A connected legacy session overrides cached evidence for that person.
    const deviceSupport = new Set((this.room.deviceSupport ?? []).map(p => p.hello.from))
    for (const [peer, pub] of this.peerPub) {
      if (!this.capablePeers.has(peer)) deviceSupport.delete(pub)
    }
    const status: EngineStatus = {
      deviceSupport,
      unidentifiedPeers: this.transport?.peers().filter(p => !this.peerPub.has(p)).length ?? 0,
      recovering: this.recovering,
      joined: this.transport !== null,
      peerCount: this.transport?.peers().length ?? 0,
      online: [...byPub].map(([pub, peerIds]) => ({
        pub,
        peerIds,
        typing: (this.typingUntil.get(pub) ?? 0) > now,
      })),
      syncing: this.syncingFrom.size > 0,
      pendingCount: this.pendingCount,
    }
    if (this.lastIssue) status.lastIssue = this.lastIssue
    return status
  }

  /** Stop (or resume) waiting for a member who has left. Affects this device only. */
  async setInactive(pub: string, on: boolean) {
    await this.locked(async () => {
      const inactive = { ...this.room.inactive }
      if (on) inactive[pub] = this.now()
      else delete inactive[pub]
      await this.updateRoom({ inactive })
    })
    this.emit()
  }

  /**
   * Turn offline delivery on with these providers, or off. New providers keep
   * the starting point. `waiting` also includes messages nobody has received yet.
   */
  async configureMailbox(provider?: string, waiting = false) {
    if (this.recovering) throw Error(RECOVERING)
    await this.locked(async () => {
      const old = this.room.mailbox
      let after = old?.after ?? this.room.seq
      if (provider && !old && waiting) {
        for (const e of await this.events())
          if (e.from === this.identity.publicKey && !e.acked && !e.gone) after = Math.min(after, e.seq - 1)
      }
      await this.updateRoom({
        mailbox: provider ? { provider, after } : undefined,
        deletions: provider && old?.provider === provider ? this.room.deletions : undefined,
      })
    })
    this.emit()
  }

  /** Remember where to notify a member. Newest signed notice wins, including a withdrawal. */
  async savePushTarget(notice: PushNotice) {
    await this.locked(async () => {
      const targets = this.room.pushTargets ?? []
      const old = targets.find(t => t.from === notice.from)
      if (!this.running || (old && old.ts >= notice.ts)) return
      await this.updateRoom({ pushTargets: [...targets.filter(t => t !== old), notice].slice(-LIMITS.summarySenders) })
    })
  }

  /** The push service says this address is gone. */
  async dropPushTarget(notice: PushNotice) {
    await this.locked(() => this.updateRoom({ pushTargets: this.room.pushTargets?.filter(t => t.sig !== notice.sig) }))
  }

  async markClaimSent(ts: number) {
    await this.locked(async () => {
      if (this.running) await this.updateRoom({ claimSent: ts })
    })
  }

  async markPushSent(endpoint: string, ts: number) {
    await this.locked(async () => {
      if (this.running) await this.updateRoom({ pushSent: { endpoint, ts } })
    })
  }

  /** A connected device of this person confirmed it stored the event. */
  reached(pub: string, id: string) {
    return [...this.peerPub].some(([peer, p]) => p === pub && this.peerHas.get(peer)?.has(id))
  }

  /** A new message arrived. One from a relay or from catching up may already have been notified. */
  onLive?: (e: StoredEvent, catchingUp: boolean) => void

  async chooseMailbox(on: boolean) {
    await this.locked(() => this.updateRoom({ mailboxChoice: on }))
  }

  async trackDeletion(job: import('../storage/types').Deletion, done = false) {
    await this.locked(async () => {
      if (!this.running || !this.room.mailbox) return
      const deletions = (this.room.deletions ?? []).filter(d => d.hash !== job.hash)
      if (!done) deletions.push(job)
      await this.updateRoom({ deletions })
    })
  }

  async markQueued(id: string, queuedUntil: number) {
    await this.locked(async () => {
      const e = await this.deps.store.getEvent(id)
      if (this.running && e?.room === this.roomId && !e.gone && e.from === this.identity.publicKey)
        await this.deps.store.putEvent({ ...e, queuedUntil })
    })
    this.emit()
  }

  hasEvent(id: string) {
    return this.deps.store.getEvent(id).then(e => e?.room === this.roomId)
  }

  /** Relay storage never counts as a peer acknowledgement. */
  async receiveMail(events: SealedEvent[]) {
    let changed = false
    for (const e of events) {
      if (!this.running || !isSealedEvent(e) || e.r !== this.roomId) break
      const result = await this.locked(() => this.ingest(e, true))
      if (result === 'rejected') break
      if (typeof result !== 'object') continue
      changed = true
      if (!result.gone && result.from !== this.identity.publicKey) this.onLive?.(result, true)
      if (!result.gone && result.type === 'chat' && result.from !== this.identity.publicKey) this.pendingDelivered.add(e.id)
    }
    if (this.pendingDelivered.size) this.scheduleReceipts()
    if (changed) this.emit()
  }

  // ---------------------------------------------------- who runs the chat

  private oldKeys: RoomKeys[] = []
  private access?: RoomAccess
  private moveTimer: ReturnType<typeof setTimeout> | null = null

  /** Open an event written under any key this chat has had. */
  async open(sealed: SealedEvent) {
    let topic = this.keys.roomId
    let result = await openEvent(sealed, this.keys.encKey, this.roomId)
    for (const keys of this.oldKeys) {
      if (result.ok || result.error !== 'decrypt-failed') break
      topic = keys.roomId
      result = await openEvent(sealed, keys.encKey, this.roomId)
    }
    return { ...result, topic }
  }

  isBarred(pub: string) {
    return !!this.access && barred(this.access, pub)
  }

  /** Replay the admin changes. If they lead to another key, or out of the chat, go there. Must run inside `locked`. */
  private async follow() {
    const self = this.identity.publicKey
    const events = (await this.deps.store.roomEvents(this.roomId)).sort(byOrder)
    const access = this.access = accessOf(this.room, events, self)
    // For the service worker, which can't work this out for each notification.
    const people: Record<string, string> = {}
    for (const e of events) if (e.type === 'profile' && access.members.has(e.from))
      people[e.from] = (e.inner?.body as BodyByType['profile'] | undefined)?.name ?? people[e.from] ?? ''
    const targets = this.room.pushTargets?.filter(t => !barred(access, t.from))
    if (JSON.stringify([people, access.locked]) !== JSON.stringify([this.room.people, !!this.room.locked]) ||
        targets?.length !== this.room.pushTargets?.length)
      await this.updateRoom({ people, locked: access.locked || undefined, pushTargets: targets })
    if (this.out) return
    if (barred(access, self)) {
      if (access.removed.has(self) || this.waited) return this.leave()
      // Left out, but not on purpose. If two changes crossed, the one that counts may still be on its way.
      this.leaveTimer ??= setTimeout(() => {
        this.waited = true
        void this.locked(() => this.follow()).finally(() => {
          this.waited = false
          this.leaveTimer = null
        }).catch(() => undefined)
      }, (this.deps.settleMs ?? 2000) * 15)
      return
    }
    // Including keys that lost: people may have written with them, or still be waiting there.
    for (const e of access.changes) {
      const { next, boxes } = e.inner!.body as Extract<AdminBody, { op: 'key' }>
      if (next === this.keys.roomId || this.oldKeys.some(k => k.roomId === next) || !boxes[self]) continue
      const secret = await openBox(this.roomId, 'key', this.identity, boxes[self])
      if (!isRoomSecret(secret) || await roomIdFromSecret(secret) !== next) continue
      this.oldKeys.unshift(await deriveRoomKeys(secret))
      const keys = this.room.keys ?? []
      if (!keys.includes(secret)) await this.updateRoom({ keys: [...keys, secret].slice(-LIMITS.oldKeys), changed: this.now() })
    }
    for (const { secret } of access.prevs) {
      const keys = this.room.keys ?? []
      if (secret === this.room.secret || keys.includes(secret) || keys.length >= LIMITS.oldKeys) continue
      const topic = await roomIdFromSecret(secret)
      if (topic === this.roomId || access.changes.some(e => (e.inner!.body as { next: string }).next === topic)) await this.learn(secret)
    }
    if (access.topic === this.keys.roomId) return
    const secret = await this.secretFor(access.topic)
    if (secret) await this.adopt(secret)
    else if (self !== access.creator) await this.leave()
  }

  private async secretFor(topic: string) {
    for (const secret of [this.room.secret, ...(this.room.keys ?? [])])
      if (await roomIdFromSecret(secret) === topic) return secret
  }

  /** Write under this key from now on. Must run inside `locked`. */
  private async adopt(secret: string) {
    const next = await deriveRoomKeys(secret)
    this.caughtUp = false
    this.finishAt = 0
    this.oldKeys = [this.keys, ...this.oldKeys].filter(k => k.roomId !== next.roomId)
    this.keys = next
    // People who join at the new address need our notification address there too.
    const pushSent = this.room.pushSent && { ...this.room.pushSent, ts: 0 }
    await this.updateRoom({ secret, changed: this.now(), pushSent, claimSent: undefined,
      keys: [...(this.room.keys ?? []), this.room.secret].filter(k => k !== secret).slice(-LIMITS.oldKeys) })
    if (!this.running) return
    // Whoever else is connected may still need the change from us.
    if (this.moveTimer) clearTimeout(this.moveTimer)
    this.moveTimer = setTimeout(() => {
      this.moveTimer = null
      void this.rejoin().then(() => this.afterChange()).catch(() => undefined)
    }, this.deps.settleMs ?? 2000)
  }

  private async leave() {
    await this.updateRoom({ out: this.now() })
    // Not awaited: this runs inside the queue the transport's handlers wait for.
    void this.leaveTransport().then(() => this.emit())
  }

  private leaveTimer: ReturnType<typeof setTimeout> | null = null
  private waited = false

  /** Whether a link with this key could tell us nothing new. */
  async knows(secret: string) {
    const { access } = this
    if (secret === this.room.secret) return true
    if (!this.room.keys?.includes(secret) || !access?.linked) return false
    const topic = await roomIdFromSecret(secret)
    return topic === this.roomId || access.changes.some(e => (e.inner!.body as { next: string }).next === topic)
  }

  /** When to finish something an admin's change left undone. */
  private finishAt = 0
  private finishTimer: ReturnType<typeof setTimeout> | null = null
  /** Whether a member or a relay has told us what was written under the current key. */
  private caughtUp = false
  heard() {
    if (this.caughtUp) return
    this.caughtUp = true
    if (this.finishAt) void this.afterChange().catch(() => undefined)
  }

  /**
   * What the admin who changed the key does next: repeat it if another change
   * won, and pass earlier keys on to people who join later. If their app was
   * closed first, any other admin does it after a while.
   */
  private async afterChange() {
    if (this.finishing) return
    this.finishing = true
    try { await this.finish() } finally { this.finishing = false }
  }
  private finishing = false

  private async finish() {
    const { access } = this
    const self = this.identity.publicKey
    if (!this.running || this.recovering || this.out || this.moveTimer || !access?.linked || !access.admins.has(self) ||
        access.topic !== this.keys.roomId) return
    const repeat = mustRepeat(access)
    const missing = repeat ? [] : await this.unshared(access)
    const by = repeat?.by ?? access.chain.at(-1)!.change?.from
    if (!repeat && !missing.length) {
      this.finishAt = 0
      return
    }
    // Before repeating a change, hear what was said under the key that won, or people who joined there would be left out.
    // Others wait longer, and not all the same, or several admins would do it together.
    this.finishAt ||= this.now() + (by !== self ? (this.deps.lateMs ?? 60_000) * (1 + (this.deps.random ?? Math.random)()) :
      repeat ? (this.deps.settleMs ?? 2000) * 5 : 0)
    const slow = repeat && by === self && !this.caughtUp ? (this.deps.lateMs ?? 60_000) : 0 // nobody has answered yet
    const wait = this.finishAt + slow - this.now()
    if (wait > 0) {
      if (this.finishTimer) clearTimeout(this.finishTimer)
      this.finishTimer = setTimeout(() => void this.afterChange().catch(() => undefined), wait)
      return
    }
    this.finishAt = 0
    if (repeat) return this.changeKey(repeat.lock ? { lock: true } : {})
    for (const secret of missing) await this.publish('admin', { op: 'prev', secret })
  }

  /** Earlier keys someone who joins with the current one couldn't find out. */
  private async unshared(access: RoomAccess) {
    const topics = new Map<string, string>()
    for (const secret of [this.room.secret, ...(this.room.keys ?? [])]) topics.set(await roomIdFromSecret(secret), secret)
    const found = new Set([access.topic])
    for (let size = 0; size !== found.size;) {
      size = found.size
      for (const { topic, secret } of access.prevs) if (found.has(topic)) found.add(await roomIdFromSecret(secret))
    }
    return [this.roomId, ...access.changes.map(e => (e.inner!.body as { next: string }).next)]
      .filter(topic => !found.has(topic)).flatMap(topic => topics.get(topic) ?? [])
  }

  private mustBeAdmin() {
    if (!this.access?.admins.has(this.identity.publicKey)) throw Error('Only admins can do that.')
    return this.access
  }

  /**
   * Replace the chat's key, leaving out whoever is being removed. It is sealed
   * to each person who stays, so it can travel the usual way.
   */
  private async changeKey({ remove, lock }: { remove?: string[]; lock?: true }) {
    await this.locked(() => this.follow()) // who is here may have changed since the last admin change
    const access = this.mustBeAdmin()
    const secret = newRoomSecret()
    const next = await roomIdFromSecret(secret)
    const staying = new Set([this.identity.publicKey, access.creator!, ...access.admins, ...access.members, ...access.invited.keys()])
    remove?.forEach(who => staying.delete(who))
    if (staying.size > LIMITS.keyBoxes) throw Error(`This works in chats of up to ${LIMITS.keyBoxes} people.`)
    const boxes: Record<string, string> = {}
    for (const who of staying) boxes[who] = await sealBox(this.roomId, 'key', who, secret)
    // Kept before anything is sent, or a crash here would lock us out too.
    await this.locked(() => this.updateRoom({ keys: [...(this.room.keys ?? []), secret].slice(-LIMITS.oldKeys) }))
    const body: AdminBody = { op: 'key', base: this.keys.roomId, next, boxes }
    if (remove) body.remove = remove
    if (lock) body.lock = lock
    await this.publish('admin', body)
  }

  async removeMember(who: string) {
    const access = this.mustBeAdmin()
    if (who === access.creator || who === this.identity.publicKey) throw Error('This person can’t be removed.')
    await this.changeKey({ remove: [who] })
  }

  async setLocked(on: boolean) {
    const access = this.mustBeAdmin()
    if (on === access.locked) return
    if (on) await this.changeKey({ lock: true })
    else await this.publish('admin', { op: 'open' })
  }

  async setAdmin(who: string, on: boolean) {
    this.mustBeAdmin()
    await this.publish('admin', { op: 'admin', who, on })
  }

  /** Let someone in, or back in. They still need the key: see `inviteTo`. */
  async addMember(who: string, name: string) {
    this.mustBeAdmin()
    await this.publish('admin', { op: 'add', who, name: name.slice(0, LIMITS.displayNameChars) })
  }

  /** Invite someone in this chat to another one. Only they can read it. */
  async sendInvite(who: string, invite: object) {
    await this.publish('admin', { op: 'invite', who, box: await sealBox(this.roomId, 'invite', who, JSON.stringify(invite)) })
  }

  /** Whether they are in the chat and have introduced themselves, so everyone can see they are. */
  isMember(pub: string) {
    return !!this.access?.members.has(pub)
  }

  /** For a notification, in case the person's app was closed when the key changed. */
  async keyFor(who: string) {
    return this.isMember(who) && this.room.keys?.length ? sealBox(this.roomId, 'push', who, this.room.secret) : undefined
  }

  /** Changes to pass on to people who were away, newest first. */
  async adminEvents() {
    const all = (await this.events()).filter(e => e.type === 'admin' && e.sealed && e.inner && !this.access?.hidden.has(e.id) &&
      (e.inner.body as AdminBody).op !== 'invite').sort((a, b) => byOrder(b, a))
    const prev = (e: StoredEvent) => (e.inner!.body as AdminBody).op === 'prev'
    return [...all.filter(e => !prev(e)).slice(0, 40), ...all.filter(prev).slice(0, 20)]
  }

  async markNoticed(topic: string, ts: number) {
    await this.locked(async () => {
      if (this.running && ts > (this.room.noticed?.[topic] ?? 0)) await this.updateRoom({ noticed: { ...this.room.noticed, [topic]: ts } })
    })
  }

  /** All locally stored events for this room (including tombstones). */
  events(): Promise<StoredEvent[]> {
    return this.deps.store.roomEvents(this.roomId)
  }

  // ------------------------------------------------------------ serialise

  /** Run store mutations one at a time so seq/lamport updates never race. */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn)
    this.chain = next.catch(() => undefined)
    return next
  }

  private async updateRoom(patch: Partial<RoomRecord>, event?: StoredEvent) {
    const next = { ...this.room, ...patch }
    await this.deps.store.commit(next, this.identity.publicKey, event)
    this.room = next
  }

  // --------------------------------------------------------- local state

  private async loadLocalState() {
    const self = this.identity.publicKey
    const events = await this.deps.store.roomEvents(this.roomId)
    // Include tombstones and recover v1 events written before a crash.
    const saved = await this.deps.store.clock(this.roomId, self)
    let seq = Math.max(this.room.seq, saved?.seq ?? 0)
    let lamport = Math.max(this.room.lamport, saved?.lamport ?? 0)
    let pending = 0
    for (const e of events) {
      if (e.from === self) seq = Math.max(seq, e.seq)
      lamport = Math.max(lamport, e.lamport)
      if (e.from === self && e.type === 'receipt' && e.inner?.type === 'receipt') {
        const body = e.inner.body as BodyByType['receipt']
        body.delivered.forEach((id) => this.receiptedDelivered.add(id))
        body.read.forEach((id) => {
          this.receiptedRead.add(id)
          this.receiptedDelivered.add(id)
        })
      }
      if (e.from === self && !e.acked && !e.gone) pending++
    }
    const deviceSupport = this.room.deviceSupport?.filter(({ peer, hello }) =>
      verifyDeviceHello(this.roomId, peer, hello))
    await this.updateRoom({ seq, lamport, deviceSupport })
    // anything received earlier but never receipted (e.g. app closed mid-debounce)
    for (const e of events) {
      if (e.from !== self && e.type === 'chat' && !e.gone && !this.receiptedDelivered.has(e.id)) {
        this.pendingDelivered.add(e.id)
      }
    }
    this.pendingCount = pending
    if (this.pendingDelivered.size) this.scheduleReceipts()
  }

  // ------------------------------------------------------------- outgoing

  private async inboxFor(pub: string, legacy = false) {
    const entries = (await this.events()).filter(e => e.type === 'inbox' && e.inner && e.from === pub &&
      (!legacy || !(e.inner.body as BodyByType['inbox']).fs))
    const latest = entries.sort((a, b) => b.seq - a.seq)[0]
    if (!latest) throw Error('Wait for this person to connect with an updated version of Sotto.')
    const body = latest.inner!.body as BodyByType['inbox']
    // Re-announcing a public key does not extend the lifetime of its private half.
    const published = entries.reduce((ts, e) =>
      (e.inner!.body as BodyByType['inbox']).key === body.key ? Math.min(ts, e.ts) : ts, latest.ts)
    return { ...body, published }
  }

  /** Every inbox key this device can still use in this room, newest last. */
  private async ownInboxKeys(): Promise<InboxKey[]> {
    return [await legacyInboxKey(this.identity, this.roomId), ...(this.room.inboxKeys ?? [])]
  }

  /** Make sure a current random inbox key exists, rotating daily and forgetting week-old keys. */
  private async rotateInbox(): Promise<InboxKey> {
    return this.locked(async () => {
      const now = this.now()
      const keys = (this.room.inboxKeys ?? []).filter(k => now - k.created < INBOX_KEEP_MS)
      let current = keys.at(-1)
      if (!current || now - current.created >= INBOX_ROTATE_MS) {
        current = newInboxKey(now)
        keys.push(current)
      }
      if (keys.length !== this.room.inboxKeys?.length || keys.at(-1) !== this.room.inboxKeys.at(-1)) {
        await this.updateRoom({ inboxKeys: keys })
      }
      return current
    })
  }

  /** Encrypt a direct snap (format 3). The recipient must have published a rotating inbox key. */
  async sealDirect(to: string, caption: string, media: Uint8Array) {
    const inbox = await this.inboxFor(to)
    if (!inbox.fs) throw Error('Ask this person to update Sotto before sending them a private snap.')
    // Reserve the entire viewing window plus clock skew before writing any media.
    if (this.now() + SNAP_LIFETIME_MS + LIMITS.futureSkewMs >= inbox.published + INBOX_KEEP_MS) {
      throw Error('This person needs to open Sotto to refresh their inbox. Keep this draft open and retry after syncing.')
    }
    const mine = await this.rotateInbox()
    await this.ensureInboxPublished(mine)
    return encryptDirect(this.roomId, this.identity.publicKey, to, inbox.key, mine, caption, media)
  }

  async readDirect(from: string, to: string, cipher: Uint8Array, enc?: 3) {
    const self = this.identity.publicKey
    const keys = await this.ownInboxKeys()
    if (enc === 3) return decryptDirect(this.roomId, self, from, to, keys, cipher)
    const peer = from === self ? to : from
    return decryptLegacy(this.roomId, self, from, to, keys, (await this.inboxFor(peer, true)).key, cipher)
  }

  /**
   * Record that we opened a snap and remove what we no longer need.
   * Direct snap: a receipt only its sender can read, then our copy of the
   * media goes. Room snap: a public receipt, and for one-opening and
   * ten-second snaps our own copy of the media goes (the sender and other
   * members keep theirs until expiry).
   */
  async markOpened(snap: { id: string; from: string; to?: string; mode: string; parts: string[]; exp?: number }) {
    const self = this.identity.publicKey
    const limited = snap.mode === 'once' || snap.mode === 'ten'
    const options = snap.exp === undefined ? {} : { exp: snap.exp }
    if (snap.to === self) {
      const inbox = await this.inboxFor(snap.from)
      if (inbox.fs) {
        const mine = await this.rotateInbox()
        await this.ensureInboxPublished(mine)
        const box = await encryptDirect(this.roomId, self, snap.from, inbox.key, mine, '', utf8(snap.id))
        await this.publish('opened', { box: toB64u(box) }, options)
      } else {
        await this.publish('opened', { target: snap.id }, options) // the sender's client can't read private receipts yet
      }
      await this.locked(async () => {
        await this.rememberOpened({ id: snap.id, by: self, ...options })
        if (limited) await this.bury(snap.parts)
      })
    } else {
      await this.publish('opened', { target: snap.id }, options)
      if (limited && snap.from !== self) await this.locked(() => this.bury(snap.parts))
    }
    this.emit()
  }

  private async rememberOpened(entry: OpenedDirect) {
    const list = this.room.openedDirect ?? []
    if (list.some(o => o.id === entry.id && o.by === entry.by)) return
    await this.updateRoom({ openedDirect: [...list, entry] })
  }

  /** A private receipt arrived. If it's for one of our direct snaps, note it and drop one-time media. Runs inside `locked`. */
  private async readReceiptBox(record: StoredEvent) {
    const self = this.identity.publicKey
    const body = record.inner!.body as { box: string }
    let target: string
    try {
      target = fromUtf8((await decryptDirect(this.roomId, self, record.from, self,
        this.room.inboxKeys ?? [], fromB64u(body.box))).bytes)
    } catch { return } // addressed to someone else, or a key we've already deleted
    const snap = await this.deps.store.getEvent(target)
    const inner = snap?.inner
    if (!snap || snap.room !== this.roomId || snap.from !== self || inner?.type !== 'snap') return
    const s = inner.body as BodyByType['snap']
    if (s.to !== record.from) return
    await this.rememberOpened(snap.exp === undefined ? { id: target, by: record.from } : { id: target, by: record.from, exp: snap.exp })
    if (s.mode === 'once' || s.mode === 'ten') await this.bury(s.parts)
  }

  /** This device's fair-deal contribution for a card round (see cards.ts). */
  cardSeed(round: string): string {
    return seedShare(this.identity, round)
  }

  sendChat(text: string, replyTo?: string): Promise<StoredEvent> {
    const body: BodyByType['chat'] = { text }
    if (replyTo) body.replyTo = replyTo
    return this.publish('chat', body)
  }

  react(target: string, emoji: string, on: boolean): Promise<StoredEvent> {
    return this.publish('reaction', { target, emoji, on })
  }

  setTitle(title: string): Promise<StoredEvent> {
    return this.publish('room', { title: title.trim().slice(0, LIMITS.roomTitleChars) })
  }

  publishProfile(): Promise<StoredEvent> {
    const { name, emoji, color } = this.deps.getSelf().profile
    return this.publish('profile', { name, emoji, color })
  }

  onOutgoing?: () => void

  /** Create, sign, encrypt and persist an event, then send it to every connected peer. */
  async publish<T extends EventType>(type: T, body: BodyByType[T], options: { exp?: number } = {}) {
    await this.deps.ready?.()
    const record = await this.locked(async () => {
      if (this.recovering) throw Error(RECOVERING)
      if (this.out) throw Error(OUT)
      const now = this.now()
      if (!this.running && (type === 'part' || type === 'snap')) throw Error('Room closed during send.')
      const seq = this.room.seq + 1
      const lamport = Math.min(this.room.lamport + 1, Number.MAX_SAFE_INTEGER)
      const inner: InnerEvent<T> = {
        v: versionFor(type),
        type,
        room: this.roomId,
        from: this.identity.publicKey,
        seq,
        lamport,
        ts: now,
        body,
      }
      if (options.exp !== undefined) inner.exp = options.exp
      const sealed = await sealEvent(inner as InnerEvent, this.identity, this.keys.encKey)
      const stored: StoredEvent = {
        id: sealed.id,
        room: this.roomId,
        from: inner.from,
        seq,
        lamport,
        ts: now,
        type,
        receivedAt: now,
        sealed,
        inner: inner as InnerEvent,
        acked: false,
      }
      if (inner.exp !== undefined) stored.exp = inner.exp
      if (this.keys.roomId !== this.roomId) stored.k = this.keys.roomId
      // Persist first: if the tab dies right now the message is still in the outbox.
      await this.updateRoom({
        seq,
        lamport,
        lastActivity: type === 'chat' || type === 'snap' ? now : this.room.lastActivity,
      }, stored)
      this.pendingCount++
      if (type === 'admin') await this.follow()
      return stored
    })
    this.broadcast([record.sealed!])
    if (type !== 'part') this.onOutgoing?.()
    this.emit()
    return record
  }

  private broadcast(sealed: SealedEvent[], exceptPeer?: string) {
    const t = this.transport
    if (!t) return
    for (const peer of t.peers()) {
      if (peer === exceptPeer) continue
      const has = this.peerHas.get(peer)
      const toSend = has ? sealed.filter((s) => !has.has(s.id)) : sealed
      for (const batch of eventBatches(toSend)) this.sendTo(peer, { t: 'ev', e: batch })
    }
  }

  private sendTo(peer: string, frame: Frame) {
    if (frame.t === 'ev' && !this.v2Peers.has(peer)) {
      const e = frame.e.filter(event => event.v === 1)
      if (!e.length) return
      frame = { ...frame, e }
    }
    this.transport?.send(frame, [peer])
  }

  private sendAll(frame: Frame) {
    this.transport?.send(frame)
  }

  /** Re-offer own unacknowledged events (e.g. a send raced a disconnect). */
  private async resendPending() {
    if (this.pendingCount === 0) return
    const self = this.identity.publicKey
    const pending = (await this.events()).filter((e) => e.from === self && !e.acked && e.sealed)
    this.pendingCount = pending.length
    if (pending.length) this.broadcast(pending.map((e) => e.sealed!))
  }

  setTyping(on: boolean) {
    const now = this.now()
    if (on && now - this.lastTypingSent < 3000) return
    this.lastTypingSent = on ? now : 0
    this.sendAll({ t: 'typ', on })
  }

  // ---------------------------------------------------------- read state

  /** Mark everything currently visible as read; sends read receipts if enabled. */
  async markRead(): Promise<void> {
    const self = this.identity.publicKey
    await this.locked(() => this.updateRoom({ lastReadAt: this.now() }))
    if (this.recovering || this.out || !this.deps.getSelf().settings.readReceipts) {
      this.emit()
      return
    }
    const events = await this.events()
    const unread = events
      .filter((e) => e.from !== self && e.type === 'chat' && !e.gone && !this.receiptedRead.has(e.id))
      .map((e) => e.id)
    if (unread.length === 0) {
      this.emit()
      return
    }
    for (const ids of chunk(unread, LIMITS.idsPerList)) {
      ids.forEach((id) => {
        this.receiptedRead.add(id)
        this.receiptedDelivered.add(id)
        this.pendingDelivered.delete(id)
      })
      await this.publish('receipt', { delivered: [], read: ids })
    }
  }

  private scheduleReceipts() {
    if (this.receiptTimer || !this.running) return
    this.receiptTimer = setTimeout(() => {
      this.receiptTimer = null
      void this.flushReceipts().catch(() => undefined) // removed meanwhile
    }, this.deps.receiptDelayMs ?? 1200)
  }

  private async flushReceipts() {
    if (this.recovering || this.out) return
    const ids = [...this.pendingDelivered].filter((id) => !this.receiptedDelivered.has(id))
    this.pendingDelivered.clear()
    for (const batch of chunk(ids, LIMITS.idsPerList)) {
      batch.forEach((id) => this.receiptedDelivered.add(id))
      await this.publish('receipt', { delivered: batch, read: [] })
    }
  }

  // -------------------------------------------------------------- profile

  private async ensureProfilePublished() {
    if (this.recovering) return
    const events = await this.events()
    const mine = events
      .filter((e) => e.from === this.identity.publicKey && e.type === 'profile' && e.inner)
      .sort((a, b) => b.lamport - a.lamport)[0]
    const body = mine?.inner?.body as BodyByType['profile'] | undefined
    if (body && this.room.handoverAt) await this.deps.adoptProfile?.(body, mine!.ts)
    const p = this.deps.getSelf().profile
    // Let back in: nothing we said before then counts, so introduce ourselves again.
    const returned = this.room.back !== undefined && mine && mine.lamport <= this.room.back
    if (!body || returned || body.name !== p.name || body.emoji !== p.emoji || body.color !== p.color) {
      await this.publishProfile()
    }
    await this.ensureInboxPublished(await this.rotateInbox(), events)
  }

  private async ensureInboxPublished(key: InboxKey, events?: StoredEvent[]) {
    const self = this.identity.publicKey
    if (!(events ?? await this.events()).some(e => e.from === self && e.type === 'inbox' &&
      (e.inner?.body as BodyByType['inbox'] | undefined)?.key === key.pub)) {
      await this.publish('inbox', { key: key.pub, fs: true })
    }
  }

  // ------------------------------------------------------------ incoming

  private onPeerJoin(peer: string) {
    const t = this.transport
    if (!t) return
    this.backoff.reset()
    const ts = this.now()
    this.sendTo(peer, {
      t: 'hello',
      from: this.identity.publicKey,
      ts,
      sig: signHello(this.identity, this.roomId, t.selfId, ts),
    })
    void this.sendSummaryTo(peer)
    this.emit()
  }

  private onPeerLeave(peer: string) {
    const pub = this.peerPub.get(peer)
    this.capablePeers.delete(peer)
    this.v2Peers.delete(peer)
    this.peerPub.delete(peer)
    this.peerHas.delete(peer)
    this.syncingFrom.delete(peer)
    this.summarised.delete(peer)
    this.recoveryMark.delete(peer)
    if (pub && ![...this.peerPub.values()].includes(pub)) this.typingUntil.delete(pub)
    this.emit()
  }

  private sendSummary() {
    for (const peer of this.transport?.peers() ?? []) void this.sendSummaryTo(peer)
  }

  private async sendSummaryTo(peer: string) {
    this.sendTo(peer, { t: 'caps', v: 2 })
    // Keep the original hello and v2 negotiation intact for older clients.
    if (this.transport) {
      const now = this.now()
      if (!this.ownHello || Math.abs(this.ownHello.ts - now) > 3600_000)
        this.ownHello = deviceHello(this.identity, this.roomId, this.transport.selfId, now)
      this.sendTo(peer, this.ownHello)
    }
    const events = await this.events()
    this.sendTo(peer, { t: 'sum', s: buildSummary(events) })
  }

  private async acceptDeviceHello(frame: DeviceHello, peer: string) {
    const transport = this.transport
    if (this.capablePeers.has(peer) && this.peerPub.get(peer) === frame.from) return
    if (!transport?.peers().includes(peer) || Math.abs(this.now() - frame.ts) > 24 * 3600_000 ||
        !verifyDeviceHello(this.roomId, peer, frame)) return this.reject('bad-device-hello')
    const known = this.peerPub.get(peer)
    if (known && known !== frame.from) return this.reject('conflicting-hello')
    this.peerPub.set(peer, frame.from)
    this.capablePeers.add(peer)
    await this.locked(async () => {
      if (this.transport !== transport || !this.capablePeers.has(peer)) return
      const proofs = (this.room.deviceSupport ?? []).filter(p => p.hello.from !== frame.from)
      proofs.push({ peer, hello: frame })
      await this.updateRoom({ deviceSupport: proofs.slice(-LIMITS.summarySenders) })
    })
    this.emit()
  }

  private reject(reason: string) {
    this.stats.rejected[reason] = (this.stats.rejected[reason] ?? 0) + 1
  }

  async onFrame(raw: unknown, fromPeer: string): Promise<void> {
    if (this.out) return
    const frame = parseFrame(raw)
    if (!frame) return this.reject('bad-frame')
    switch (frame.t) {
      case 'device':
        return this.acceptDeviceHello(frame, fromPeer)
      case 'caps':
        this.v2Peers.add(fromPeer)
        return
      case 'hello': {
        if (Math.abs(this.now() - frame.ts) > 24 * 3600_000) return this.reject('stale-hello')
        if (!verifyHello(frame.from, this.roomId, fromPeer, frame.ts, frame.sig)) return this.reject('bad-hello')
        const known = this.peerPub.get(fromPeer)
        if (known && known !== frame.from) return this.reject('conflicting-hello')
        this.peerPub.set(fromPeer, frame.from)
        // A returning client may have downgraded. Require a fresh signed
        // capability before retaining its previous support after disconnect.
        if (!this.capablePeers.has(fromPeer) && this.room.deviceSupport?.some(p => p.hello.from === frame.from)) {
          await this.locked(async () => {
            if (this.capablePeers.has(fromPeer)) return
            await this.updateRoom({ deviceSupport: this.room.deviceSupport?.filter(p => p.hello.from !== frame.from) })
          })
        }
        this.emit()
        return
      }
      case 'sum': {
        if (this.room.recovering) await this.learnOwnSeq(frame.s, fromPeer)
        const events = await this.events()
        // Legacy clients cannot acknowledge new event types. Exclude those
        // before paging so media never crowds chat out of their sync replies.
        // On our way to a new key, this connection is only for telling people so. Its old links may still be about.
        const compatible = this.moveTimer ? events.filter(e => e.type === 'admin') :
          this.v2Peers.has(fromPeer) ? events : events.filter(e => e.sealed?.v === 1)
        const missing = missingFrom(frame.s, compatible, 2000, this.peerHas.get(fromPeer))
        for (const batch of eventBatches(missing.map(e => e.sealed!))) {
          this.sendTo(fromPeer, { t: 'ev', e: batch, s: 1 })
        }
        this.sendTo(fromPeer, { t: 'sd', n: missing.length })
        return
      }
      case 'sd': {
        this.syncingFrom.delete(fromPeer)
        this.emit()
        if (this.recovering) await this.continueRecovery(fromPeer, frame.n)
        if (!this.moveTimer) void Promise.allSettled([...this.ingesting]).then(() => this.heard())
        return
      }
      case 'ack': {
        const has = this.peerHasSet(fromPeer)
        frame.ids.forEach((id) => has.add(id))
        const changed = await this.locked(() => this.deps.store.markAcked(frame.ids))
        const self = this.identity.publicKey
        if (changed.length) {
          // markAcked may touch others' events too (harmless); recount own pending
          const pending = (await this.events()).filter((e) => e.from === self && !e.acked && !e.gone)
          this.pendingCount = pending.length
          this.emit()
        }
        return
      }
      case 'typ': {
        const pub = this.peerPub.get(fromPeer)
        if (!pub) return
        if (frame.on) this.typingUntil.set(pub, this.now() + 6000)
        else this.typingUntil.delete(pub)
        this.emit()
        return
      }
      case 'ev': {
        const work = this.onEvents(frame.e, fromPeer, frame.s === 1)
        this.ingesting.add(work)
        return work.finally(() => this.ingesting.delete(work))
      }
    }
  }

  // ------------------------------------------------- restored identities

  /**
   * After restoring a backup we don't know which sequence numbers we used.
   * Peers do, including numbers whose events expired. The claim is unsigned,
   * so it may only skip ahead by a bounded amount.
   */
  private async learnOwnSeq(summary: Summary, peer: string) {
    const own = summary[this.identity.publicKey]
    const top = own ? Math.max(own.c, ...(own.x ?? [])) : 0
    await this.locked(async () => {
      if (top > this.room.seq && top - this.room.seq <= LIMITS.seqJump) await this.updateRoom({ seq: top })
    })
    this.summarised.add(peer)
  }

  /** A peer finished one page of history. Ask for more, or start sending once there is none. */
  private async continueRecovery(peer: string, sent: number) {
    await Promise.allSettled([...this.ingesting])
    if (!this.running || !this.recovering || !this.transport?.peers().includes(peer)) return
    // Stop when a page adds nothing, even if the peer keeps offering events we reject.
    const more = sent > 0 && this.stats.stored > (this.recoveryMark.get(peer) ?? 0)
    this.recoveryMark.set(peer, this.stats.stored)
    if (more) return this.sendSummaryTo(peer)
    if (!this.summarised.has(peer)) return // retried on the next tick
    await this.finishRecovery()
  }

  /** Seen on a relay: we already used this number, even if the content can't be fetched. */
  async noteOwn(seq: number, lamport: number) {
    await this.locked(async () => {
      if (seq > this.room.seq && seq - this.room.seq <= LIMITS.seqJump)
        await this.updateRoom({ seq, lamport: Math.max(lamport, this.room.lamport) })
    })
  }

  /**
   * Our own numbering is known again, from a member or from the relays.
   * `skip` leaves a gap for messages the relays may already have dropped.
   */
  async finishRecovery(skip = 0) {
    if (skip) await this.locked(() => this.updateRoom({ seq: this.room.seq + skip }))
    await this.locked(() => this.updateRoom({
      recovering: 'done',
      ...(this.room.handoverAt ? { lastReadAt: this.now() } : {}),
      // What the other copy sent is on the relays already.
      ...(this.room.mailbox ? { mailbox: { ...this.room.mailbox, after: this.room.seq } } : {}),
    }))
    await this.loadLocalState() // own receipts arrived with the history
    await this.ensureProfilePublished()
    this.scheduleReceipts()
    this.emit()
  }

  private peerHasSet(peer: string) {
    let set = this.peerHas.get(peer)
    if (!set) {
      set = new Set()
      this.peerHas.set(peer, set)
    }
    if (set.size > 50_000) set.clear()
    return set
  }

  private async onEvents(list: unknown[], fromPeer: string, isSyncBatch: boolean) {
    if (isSyncBatch) this.syncingFrom.set(fromPeer, this.now())
    const held: string[] = []
    const fresh: StoredEvent[] = []
    const peerHas = this.peerHasSet(fromPeer)
    for (const candidate of list) {
      this.stats.received++
      if (!isSealedEvent(candidate)) {
        this.reject('bad-envelope')
        continue
      }
      if (candidate.r !== this.roomId) {
        this.reject('wrong-room')
        continue
      }
      peerHas.add(candidate.id)
      const result = await this.locked(() => this.ingest(candidate))
      if (result === 'stored' || result === 'duplicate') held.push(candidate.id)
      if (typeof result === 'object') {
        held.push(candidate.id)
        fresh.push(result)
      }
    }
    // Acknowledge everything we hold so the sender can mark it 'sent'.
    for (const ids of chunk(held, LIMITS.idsPerList)) this.sendTo(fromPeer, { t: 'ack', ids })

    if (fresh.length === 0) {
      if (isSyncBatch) this.emit()
      return
    }
    const self = this.identity.publicKey
    for (const e of fresh) {
      if (e.from !== self && e.type === 'chat' && !e.gone) this.pendingDelivered.add(e.id)
    }
    if (this.pendingDelivered.size) this.scheduleReceipts()
    for (const e of fresh) if (e.from !== self && !e.gone) this.onLive?.(e, isSyncBatch)

    // Eager relay of live (non-sync) traffic to peers that may not have it:
    // skip the peer it came from, the author, and peers known to hold it.
    // Sync batches are not re-broadcast: every peer pulls for itself.
    if (!isSyncBatch) {
      const live = fresh.filter((e) => e.sealed)
      const t = this.transport
      if (t && live.length) {
        for (const peer of t.peers()) {
          if (peer === fromPeer) continue
          const pub = this.peerPub.get(peer)
          const has = this.peerHas.get(peer)
          const toSend = live.filter((e) => e.from !== pub && !has?.has(e.id)).map((e) => e.sealed!)
          if (toSend.length) {
            this.stats.forwarded += toSend.length
            for (const batch of eventBatches(toSend)) this.sendTo(peer, { t: 'ev', e: batch })
          }
        }
      }
    }
    this.emit()
  }

  /** Validate and store one sealed event. Must run inside `locked`. */
  private async ingest(sealed: SealedEvent, mailbox = false): Promise<'stored' | 'duplicate' | 'rejected' | StoredEvent> {
    const store = this.deps.store
    if (await store.getEvent(sealed.id)) {
      this.stats.duplicates++
      return 'duplicate'
    }
    if (this.out || this.closed) return 'rejected'
    const opened = await this.open(sealed)
    if (!opened.ok) {
      this.reject(opened.error)
      return 'rejected'
    }
    const inner = opened.inner
    if (mailbox && inner.from === this.identity.publicKey && !this.recovering) return 'rejected'
    const now = this.now()
    if (inner.ts > now + LIMITS.futureSkewMs) {
      this.reject('future-timestamp')
      return 'rejected'
    }
    // Accepting a huge clock would push ours to a value nobody can send after.
    if (inner.lamport - this.room.lamport > LIMITS.lamportJump) {
      this.reject('clock-jump')
      return 'rejected'
    }
    const sameSlot = await store.findBySenderSeq(this.roomId, inner.from, inner.seq)
    if (sameSlot) {
      // Same sender reused a sequence number with different content: keep the first.
      this.reject('equivocation')
      return 'rejected'
    }
    const expired = inner.exp !== undefined && inner.exp <= now
    const record: StoredEvent = {
      id: sealed.id,
      room: this.roomId,
      from: inner.from,
      seq: inner.seq,
      lamport: inner.lamport,
      ts: inner.ts,
      type: inner.type,
      receivedAt: now,
    }
    if (inner.exp !== undefined) record.exp = inner.exp
    if (opened.topic !== this.roomId) record.k = opened.topic
    if (expired) record.gone = true
    else {
      record.sealed = sealed
      record.inner = inner
    }
    if (inner.from === this.identity.publicKey) record.acked = true // our own event coming back (e.g. after reinstall)
    const patch: Partial<RoomRecord> = { lamport: Math.max(this.room.lamport, inner.lamport) }
    if (inner.from === this.identity.publicKey) patch.seq = Math.max(this.room.seq, inner.seq)
    if ((inner.type === 'chat' || inner.type === 'snap') && !expired) patch.lastActivity = Math.max(this.room.lastActivity, now)
    await this.updateRoom(patch, record)
    this.stats.stored++
    if (!expired && inner.type === 'opened' && 'box' in inner.body && inner.from !== this.identity.publicKey) {
      await this.readReceiptBox(record)
    }
    if (inner.type === 'admin') await this.onAdmin(inner.body as AdminBody, inner.from)
    else if (inner.type === 'profile' || (this.isBarred(inner.from) && lets(this.access!, inner.from, opened.topic))) await this.follow()
    return record
  }

  private async onAdmin(body: AdminBody, from: string) {
    if (body.op === 'invite') return
    if (body.op !== 'prev') return this.follow()
    await this.follow()
    if (this.access?.linked) return // follow() has taken what it needs
    // Who else is an admin isn't known yet. Don't let one person fill the list.
    if (from !== this.access?.creator && (await this.events()).filter(e => e.from === from &&
      (e.inner?.body as Partial<AdminBody> | undefined)?.op === 'prev').length > 16) return
    const keys = this.room.keys ?? []
    if (keys.includes(body.secret) || body.secret === this.room.secret || keys.length >= LIMITS.oldKeys) return
    await this.learn(body.secret)
  }

  /** An earlier key. Must run inside `locked`. */
  private async learn(secret: string) {
    this.oldKeys.push(await deriveRoomKeys(secret))
    await this.updateRoom({ keys: [secret, ...(this.room.keys ?? [])], changed: this.room.changed ?? this.now() })
    // Peers already offered what was written under it, and we couldn't open it then.
    setTimeout(() => this.sendSummary())
  }

  // --------------------------------------------------- expiry and bounds

  async expireAndPrune(): Promise<number> {
    return this.locked(async () => {
      const now = this.now()
      const events = await this.deps.store.roomEvents(this.roomId)
      const live = events.filter((e) => !e.gone)
      const toBury = new Set<StoredEvent>(live.filter((e) => e.exp !== undefined && e.exp <= now))
      const overflow = live.length - LIMITS.eventsPerRoom
      if (overflow > 0) {
        // oldest first, but never an own event still waiting to be sent
        live
          .filter((e) => !(e.from === this.identity.publicKey && !e.acked) && e.type !== 'admin')
          .sort((a, b) => a.lamport - b.lamport)
          .slice(0, overflow)
          .forEach((e) => toBury.add(e))
      }
      await this.buryEvents(toBury)
      const openedDirect = (this.room.openedDirect ?? []).filter(o => o.exp === undefined || o.exp > now)
      if (openedDirect.length !== (this.room.openedDirect?.length ?? 0)) await this.updateRoom({ openedDirect })
      // Forward secrecy: forget old inbox keys. The newest stays until a replacement is published.
      const keys = this.room.inboxKeys ?? []
      const kept = keys.filter((k, i) => i === keys.length - 1 || now - k.created < INBOX_KEEP_MS)
      if (kept.length !== keys.length) await this.updateRoom({ inboxKeys: kept })
      if (toBury.size) this.emit()
      return toBury.size
    })
  }

  /** Replace events with tombstones by id, e.g. media nobody needs after a one-time opening. Must run inside `locked`. */
  private async bury(ids: string[]) {
    const found = await Promise.all(ids.map(id => this.deps.store.getEvent(id)))
    await this.buryEvents(found.filter((e): e is StoredEvent => !!e && e.room === this.roomId && !e.gone))
  }

  private async buryEvents(events: Iterable<StoredEvent>) {
      for (const e of events) {
        const tomb: StoredEvent = {
          id: e.id,
          room: e.room,
          from: e.from,
          seq: e.seq,
          lamport: e.lamport,
          ts: e.ts,
          type: e.type,
          receivedAt: e.receivedAt,
          gone: true,
        }
        if (e.exp !== undefined) tomb.exp = e.exp
        if (e.k !== undefined) tomb.k = e.k
        if (e.acked !== undefined) tomb.acked = e.acked
        await this.deps.store.putEvent(tomb)
      }
  }
}

// A frame of 100 media chunks could exceed the transport's byte limit.
// Envelope fields are bounded ASCII, including the base64url ciphertext.
export function eventBatches(events: SealedEvent[]) {
  const batches: SealedEvent[][] = []
  let bytes = 0
  for (const e of events) {
    const size = e.c.length + 256
    if (!batches.length || bytes + size > LIMITS.frameBytes || batches.at(-1)!.length >= LIMITS.eventsPerFrame) {
      batches.push([])
      bytes = 0
    }
    batches.at(-1)!.push(e)
    bytes += size
  }
  return batches
}
