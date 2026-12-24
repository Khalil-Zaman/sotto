/**
 * AppController: glue between storage, one RoomEngine per conversation and the
 * React UI. Exposes an immutable snapshot for useSyncExternalStore.
 */
import { callsFor } from '../messaging/calls'
import { localDevice, ownerKey } from '../crypto/devices'
import { receiverKey } from '../crypto/transfer'
import { makeTransfer, readTransfer } from './transfer'
import type { Mailbox } from './mailbox'
import { provider, pushOrigin } from './mailConfig'
import type { Pusher } from './pusher'
import { encryptPush, newVapid, vapidHeader } from '../crypto/push'
import { forwardPush } from '../network/push'
import { fromB64u, randomBytes, toB64u, utf8 } from '../crypto/encoding'
import { handoverHash } from '../crypto/handover'
import { addManifest } from '../pwa/install'
import { isInstalled, isIOS } from '../pwa/platform'
import { clearNotices, describe, notifies, showNotice } from '../pwa/notice'
import { generateIdentity, identityFromSecret } from '../crypto/identity'
import { openBox } from '../crypto/box'
import { newRoomSecret, roomIdFromSecret } from '../crypto/room'
import { RoomEngine, type EngineStatus } from '../messaging/engine'
import { buildRoomView, personIn, type RoomView } from '../messaging/view'
import type { TransportFactory } from '../network/transport'
import { IdbStore } from '../storage/idb'
import { MemoryStore } from '../storage/memory'
import { addressee, isChatInvite, LIMITS, type ChatInvite, type Handover } from '../protocol/schema'
import type { Profile, RoomRecord, SelfRecord, Settings, Store, StoredEvent } from '../storage/types'
import type { Invite } from './invite'
import { needsName, randomProfile } from './names'

const notificationsKey = 'sotto.notifications' // 'on' or 'off', once chosen
const laterKey = 'sotto.notifications-later'
const lostKey = 'sotto.notifications-lost'
/** The phone allows notifications, yet dropped this device's address. */
export const notificationsLost = {
  get: () => localStorage.getItem(lostKey) !== null,
  clear: () => localStorage.removeItem(lostKey),
}
/** "Not now" means a few days. */
export const notificationsLater = {
  set: () => localStorage.setItem(laterKey, String(Date.now())),
  get: () => Number(localStorage.getItem(laterKey)) + 3 * 86400_000 > Date.now(),
}

export type Phase = 'loading' | 'ready' | 'other-tab' | 'taken-over' | 'paused' | 'moved' | 'error'

export interface StorageInfo {
  /** IndexedDB available (false = memory only, history lost on close) */
  durable: boolean
  /** browser granted persistent storage (won't be evicted under pressure) */
  persisted: boolean | null
  usageBytes?: number
}

export interface Snapshot {
  phase: Phase
  error?: string
  self?: SelfRecord
  /** true until the user has looked at / changed their generated name */
  rooms: RoomView[]
  status: Record<string, EngineStatus>
  storage: StorageInfo
  /** Chats someone we already know wants to add us to. */
  asks: ChatAsk[]
  /** A link with a key we don't have, for a chat we're in. */
  relink?: { roomId: string; title: string }
}

export interface ChatAsk { id: string; from: string; via: string; title?: string; invite: Invite }
export interface Contact { pub: string; name: string; emoji: string; color: string; via: string }

type Listener = () => void

/** Newer than the claim it replaces, even if that device's clock is ahead. */
const newClaim = (seen = 0) => ({ id: toB64u(randomBytes(16)), ts: Math.max(Date.now(), seen + 1) })
/** Only iPhones, and anyone who has already moved, can have a second copy. */
const mayHaveMoved = (self: SelfRecord) => !!self.claim || isIOS()

const answeredKey = 'sotto.answered'
/** Changes whenever a chat's addresses do. */
const oldKeysOf = (engine: RoomEngine) => {
  const { keys = [], changed = 0 } = engine.getRoom()
  return engine.recovering || changed + 90 * 86400_000 > Date.now() ? keys.slice(-5) : []
}
const keysOf = (engine: RoomEngine) => [engine.getRoom().secret, ...oldKeysOf(engine)].join()

const LOCK_NAME = 'sotto-active-tab'

export class AppController {
  private store!: Store
  private self!: SelfRecord
  private mailboxes = new Map<string, Mailbox>()
  private pushers = new Map<string, Pusher>()
  private engines = new Map<string, RoomEngine>()
  private views = new Map<string, RoomView>()
  private listeners = new Set<Listener>()
  private refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private releaseLock: (() => void) | null = null
  private snap: Snapshot = {
    phase: 'loading',
    rooms: [],
    status: {},
    asks: [],
    storage: { durable: false, persisted: null },
  }

  /** `handover`: what this app's Home Screen icon carried across from the browser. */
  constructor(private transports: TransportFactory, private handover?: Handover) {}

  // ---------------------------------------------------------- snapshot

  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  getSnapshot = () => this.snap

  private publish(patch: Partial<Snapshot> = {}) {
    const rooms = [...this.views.values()].sort((a, b) => {
      const ra = this.engines.get(a.id)?.getRoom().lastActivity ?? 0
      const rb = this.engines.get(b.id)?.getRoom().lastActivity ?? 0
      return rb - ra
    })
    const status: Record<string, EngineStatus> = {}
    for (const [id, e] of this.engines) status[id] = e.status()
    this.snap = { ...this.snap, ...patch, rooms, status, self: this.self, asks: [...this.asks.values()].filter(a => {
      const engine = this.engines.get(a.invite.roomId!)
      return !engine || engine.out
    }) }
    this.listeners.forEach((l) => l())
    this.offerHandover()
  }

  // ---------------------------------------------------------- lifecycle

  async init(): Promise<void> {
    try {
      const gotLock = await this.acquireTabLock(false)
      if (!gotLock) {
        this.publish({ phase: 'other-tab' })
        return
      }
      await this.boot()
    } catch (err) {
      console.error(err)
      this.publish({ phase: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

  /** Take over from another tab that has the app open. */
  async takeOver(): Promise<void> {
    await this.acquireTabLock(true)
    await this.boot()
  }

  /**
   * Only one tab runs the messaging engines: two tabs sharing one identity
   * would race on sequence numbers.
   */
  private acquireTabLock(steal: boolean): Promise<boolean> {
    if (!('locks' in navigator)) return Promise.resolve(true)
    return new Promise((resolve) => {
      navigator.locks
        .request(LOCK_NAME, steal ? { steal: true } : { ifAvailable: true }, (lock) => {
          if (!lock) {
            resolve(false)
            return undefined
          }
          resolve(true)
          return new Promise<void>((release) => (this.releaseLock = release))
        })
        .catch(() => {
          // lock stolen by another tab
          void this.shutdown().then(() => this.publish({ phase: 'taken-over' }))
        })
    })
  }

  private async boot() {
    let durable = true
    try {
      this.store = await IdbStore.open()
    } catch {
      durable = false
      this.store = new MemoryStore()
    }
    let self = await this.store.loadSelf()
    // An app that already has chats keeps them. The icon repeats this on every launch.
    if (this.handover && durable && !(await this.store.listRooms()).length) self = await this.acceptHandover(this.handover, self)
    this.handover = undefined
    if (!self) {
      self = {
        identity: generateIdentity(),
        profile: randomProfile(),
        settings: { readReceipts: true },
        createdAt: Date.now(),
      }
    }
    if (self.personKey === undefined) {
      self = { ...self, personKey: self.identity.publicKey }
      await this.store.saveSelf(self)
    }
    ownerKey(self)
    this.self = self
    const storage: StorageInfo = { durable, persisted: null }
    this.publish({ phase: 'loading', storage })

    if (this.store instanceof IdbStore && await this.store.pausedFor()) {
      this.publish({ phase: 'paused' })
      return
    }
    if (self.moved) {
      this.publish({ phase: 'moved' })
      return
    }
    for (const room of await this.store.listRooms()) {
      if (this.self.moved) break
      await this.startRoom(room)
    }
    if (this.self.moved) {
      await this.stopRooms() // including any that were still opening
      return
    }
    this.publish({ phase: 'ready' })

    window.addEventListener('online', this.resumeAll)
    if (isIOS() && !isInstalled()) window.addEventListener('hashchange', this.refreshOffer)
    document.addEventListener('visibilitychange', this.onVisibility)
    window.addEventListener('pageshow', this.resumeAll)
    void this.refreshStorageInfo()
    void this.checkPush().catch(() => undefined)
  }

  // ------------------------------------------------- iPhone Home Screen

  /**
   * Give a new Home Screen icon this person's key and chats. iOS reads it once
   * per page load, so anything that changes later (name, message numbers) is
   * recovered from the chats, and a different list of chats needs a fresh page.
   */
  private offerHandover() {
    if (this.offered || this.offerTimer || this.snap.phase !== 'ready' || !isIOS() || isInstalled()) return
    this.offerTimer = setTimeout(() => {
      this.offerTimer = undefined
      // An invite is still being joined.
      if (this.snap.phase !== 'ready' || !this.engines.size || !this.snap.storage.durable || location.hash.startsWith('#join=')) return
      const { identity, profile, settings } = this.self
      // iOS keeps the first icon address it reads, so wait for a real name.
      if (needsName(profile.name)) return
      const h: Handover = { v: 1, at: Date.now(), key: identity.secretKey, receipts: settings.readReceipts,
        profile: { name: profile.name, emoji: profile.emoji, color: profile.color }, rooms: [] }
      if (settings.offlineDelivery !== undefined) h.offline = settings.offlineDelivery
      for (const [id, engine] of this.engines) {
        if (engine.out) continue
        const room = engine.getRoom()
        const view = this.views.get(id)
        const title = view?.hasExplicitTitle ? view.title : room.inviteTitle
        h.rooms.push({ s: room.secret, q: room.seq, l: room.lamport, ...(title ? { t: title } : {}),
          ...(room.mailboxChoice === undefined ? {} : { o: room.mailboxChoice }),
          ...(room.keys || room.start ? { i: id } : {}), ...(room.creator ? { c: room.creator } : {}) })
      }
      this.offered = { rooms: this.roomSet(), at: h.at }
      void addManifest(handoverHash(h)).catch(() => (this.offered = undefined))
    }, 300)
  }
  private offerTimer?: ReturnType<typeof setTimeout>
  private offered?: { rooms: string; at: number }
  private roomSet = () => this.self.identity.publicKey + [...this.engines.keys()].sort().join()

  /** Called between screens, when reloading loses nothing. */
  private refreshOffer = () => {
    if (this.snap.phase !== 'ready' || location.hash.startsWith('#join=')) return
    if (!this.offered) this.offerHandover()
    else if (this.offered.rooms !== this.roomSet() || this.offered.at + 86400000 < Date.now()) location.reload()
  }

  /** The other copy may have changed the name after the icon was made. */
  private adoptProfile = async ({ name, emoji, color }: Profile, ts: number) => {
    if (ts <= (this.self.profileAt ?? 0)) return
    const { profile } = this.self
    this.self = { ...this.self, profileAt: ts, profile: { name, emoji, color } }
    await this.store.saveSelf(this.self)
    this.publish({})
    if (profile.name === name && profile.emoji === emoji && profile.color === color) return
    // Chats that finished before this one have the older name.
    for (const e of this.engines.values()) if (!e.recovering && !e.out) void e.publishProfile().catch(() => undefined)
  }

  /** First launch from the Home Screen: continue as the person who added it. */
  private async acceptHandover(h: Handover, existing: SelfRecord | undefined): Promise<SelfRecord> {
    const identity = identityFromSecret(h.key)
    // Taken once already. Deleted chats stay deleted.
    if (existing?.handedOver) return existing
    const settings: Settings = { readReceipts: h.receipts }
    if (h.offline !== undefined) settings.offlineDelivery = h.offline
    const self: SelfRecord = { identity, personKey: identity.publicKey, profile: h.profile, settings, createdAt: Date.now(), claim: newClaim(), profileAt: h.at, handedOver: true }
    const rooms: RoomRecord[] = []
    for (const r of h.rooms) {
      const topic = await roomIdFromSecret(r.s)
      const room: RoomRecord = { id: r.i ?? topic, secret: r.s, createdAt: h.at, lastActivity: h.at,
        seq: r.q, lamport: r.l, lastReadAt: h.at, recovering: 'syncing', handoverAt: h.at }
      if (r.i && r.i !== topic) Object.assign(room, { start: topic, back: r.l })
      if (r.c) room.creator = r.c
      if (r.t) room.inviteTitle = r.t
      if (r.o !== undefined) room.mailboxChoice = r.o
      if (provider && (r.o ?? h.offline ?? true)) room.mailbox = { provider, after: r.q }
      rooms.push(room)
    }
    await (this.store as IdbStore).installHandover(self, rooms)
    return self
  }

  /** The same person is active in another copy. Stop before sending anything. */
  private async stepAside(claimSeen: number) {
    if (this.self.moved) return
    this.self = { ...this.self, moved: Date.now(), claimSeen }
    for (const e of this.engines.values()) e.yield()
    await this.store.saveSelf(this.self)
    await this.stopRooms()
    this.publish({ phase: 'moved' })
  }

  async takeBack() {
    const { moved = Date.now(), ...self } = this.self
    for (const room of await this.store.listRooms())
      await this.store.putRoom({ ...room, recovering: 'syncing', handoverAt: moved, claimSent: undefined })
    await this.store.saveSelf({ ...self, handedOver: true, claim: newClaim(self.claimSeen) })
    location.reload()
  }

  private gates = new Map<string, { wait: Promise<void>; open: () => void }>()
  /** Copies that might have been replaced check the relays first, for at most a few seconds. */
  private gate(id: string) {
    if (!mayHaveMoved(this.self)) return
    let open = () => {}
    const wait = new Promise<void>((resolve) => { open = resolve })
    this.gates.set(id, { wait, open })
    setTimeout(open, 4000)
  }

  private async stopRooms() {
    for (const timer of this.refreshTimers.values()) clearTimeout(timer)
    this.refreshTimers.clear()
    window.removeEventListener('online', this.resumeAll)
    document.removeEventListener('visibilitychange', this.onVisibility)
    window.removeEventListener('pageshow', this.resumeAll)
    for (const id of [...this.mailboxes.keys()]) this.closeMailbox(id)
    await Promise.all([...this.engines.values()].map((e) => e.stop()))
    this.engines.clear()
    this.views.clear()
  }

  async shutdown() {
    await this.stopRooms()
    this.releaseLock?.()
    this.releaseLock = null
  }

  private onVisibility = () => {
    if (document.visibilityState === 'visible') this.resumeAll()
    else {
      for (const box of this.mailboxes.values()) box.hurry()
      for (const p of this.pushers.values()) p.hurry()
    }
  }

  resumeAll = () => {
    for (const e of this.engines.values()) e.resume()
    for (const box of [...this.mailboxes.values(), ...[...this.oldBoxes.values()].flat()]) box.resume()
    void this.checkPush().catch(() => undefined)
  }

  // -------------------------------------------------------------- rooms

  private async startRoom(room: RoomRecord): Promise<RoomEngine> {
    const existing = this.engines.get(room.id)
    if (existing) return existing
    const engine = await RoomEngine.open(
      { store: this.store, getSelf: () => this.self, transports: this.transports, ready: () => this.gates.get(room.id)?.wait,
        adoptProfile: this.adoptProfile },
      room
    )
    if (provider && room.mailbox) this.gate(room.id)
    this.engines.set(room.id, engine)
    if (this.self.moved) {
      engine.yield()
      return engine
    }
    engine.subscribe(() => this.scheduleRefresh(room.id))
    engine.onLive = (e, catchingUp) => {
      // Only what was just sent: older messages have already had their notification.
      if (!catchingUp || e.ts > Date.now() - 120_000) void this.noticeLive(room.id, e)
    }
    await this.refreshView(room.id)
    void engine.start().catch((err) => console.error('room start failed', err))
    await this.applyMailbox(room.id)
    return engine
  }

  /** On unless turned off for this chat or in Settings. */
  offlineDelivery(id: string) {
    return this.engines.get(id)?.getRoom().mailboxChoice ?? this.self.settings.offlineDelivery ?? true
  }

  private mailboxWork = new Map<string, Promise<void>>()
  private waitingMailbox = new Set<string>()

  /** Start or stop a chat's mailbox to match the current choice, one change at a time. */
  private applyMailbox(id: string) {
    const work = (this.mailboxWork.get(id) ?? Promise.resolve()).then(async () => {
      const engine = this.engines.get(id)
      // A restored identity can't send yet. refreshView tries again once it can.
      if (!engine || !provider) return
      if (engine.recovering && engine.getRoom().mailbox?.provider !== provider) {
        this.waitingMailbox.add(id)
        return
      }
      if (engine.out) return this.closeMailbox(id)
      // A changed key means a new address, and one more old one to watch.
      if (this.mailboxes.has(id) && this.mailKeys.get(id) !== keysOf(engine)) this.closeMailbox(id, true)
      const current = this.mailboxes.get(id)
      const { mailbox, mailboxChoice } = engine.getRoom()
      if (!this.offlineDelivery(id)) {
        await current?.withdraw()
        this.closeMailbox(id)
        if (mailbox) await engine.configureMailbox()
      } else if (!current) {
        // Someone who turned it back on chose what stays direct. By default,
        // messages already waiting are exactly the ones worth queueing.
        if (mailbox?.provider !== provider) await engine.configureMailbox(provider, mailboxChoice === undefined)
        const { Mailbox } = await import('./mailbox')
        if (this.engines.get(id) !== engine || !this.offlineDelivery(id)) return
        let pusher: Pusher | undefined
        if (pushOrigin) {
          const { Pusher } = await import('./pusher')
          if (this.engines.get(id) !== engine) return
          pusher = this.pushers.get(id) ?? new Pusher(engine, pushOrigin, location.origin, () => this.pushInfo(id))
          this.pushers.set(id, pusher)
        }
        this.mailKeys.set(id, keysOf(engine))
        this.oldBoxes.set(id, oldKeysOf(engine).map(old => new Mailbox(engine, localDevice(this.self).device, () => undefined, {
          checked: () => { if (engine.recovering) this.mailboxes.get(id)?.wake() },
        }, old)))
        this.mailboxes.set(id, new Mailbox(engine, localDevice(this.self).device, () => this.publish(), {
          self: () => this.self, push: () => pushOrigin ? this.self.push : undefined, queued: (e) => pusher?.queued(e),
          checked: () => this.gates.get(id)?.open(), moved: (ts) => void this.stepAside(ts),
          // Continuing from another copy, whose latest messages may be at an earlier address.
          settled: () => this.mailKeys.get(id) === keysOf(engine) && !!this.oldBoxes.get(id)?.every(box => box.complete),
        }))
      }
    }).catch(() => console.warn('Offline delivery could not start'))
    this.mailboxWork.set(id, work)
    return work
  }

  private oldBoxes = new Map<string, Mailbox[]>()
  /** Which keys a chat's mailboxes were opened for. */
  private mailKeys = new Map<string, string>()

  private closeMailbox(id: string, keepPusher = false) {
    this.mailboxes.get(id)?.stop()
    this.mailboxes.delete(id)
    this.oldBoxes.get(id)?.forEach(box => box.stop())
    this.oldBoxes.delete(id)
    if (keepPusher) return
    this.pushers.get(id)?.stop()
    this.pushers.delete(id)
  }

  // ------------------------------------------------------ notifications

  private async pushInfo(id: string) {
    await this.refreshView(id) // whose turn it is, after the move just made
    const view = this.views.get(id)
    const group = (view?.members.length ?? 0) > 2 && view?.hasExplicitTitle
    return { name: this.self.profile.name, title: group ? view!.title : undefined,
      calls: (pub: string, event: string) => callsFor(this.views.get(id), event, pub),
      skip: (pub: string) => !!view?.members.find((m) => m.pub === pub)?.inactive || !!view?.former.some(m => m.pub === pub) }
  }

  /**
   * 'install': iPhone and iPad only allow notifications for apps on the Home
   * Screen. undefined: not possible here.
   */
  notifications(): 'on' | 'off' | 'blocked' | 'install' | undefined {
    if (!pushOrigin || !this.snap.storage.durable) return undefined
    if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window))
      return isIOS() ? 'install' : undefined
    if (Notification.permission === 'denied') return 'blocked'
    return this.self?.push && Notification.permission === 'granted' ? 'on' : 'off'
  }

  private enabling?: Promise<void>

  /** Must start from a tap: browsers ignore permission requests otherwise. */
  enableNotifications() {
    return this.enabling ??= this.askAndSubscribe().finally(() => { this.enabling = undefined })
  }

  private async askAndSubscribe() {
    localStorage.setItem(notificationsKey, 'on')
    const answer = await Notification.requestPermission()
    if (answer !== 'granted') {
      if (answer === 'default') notificationsLater.set() // closed without choosing
      this.publish()
      return
    }
    // A phone that can't reach its notification service never answers. A late answer still counts.
    let timer: ReturnType<typeof setTimeout>
    await Promise.race([this.subscribePush(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Notification service unavailable')), 20_000)
    })]).finally(() => clearTimeout(timer))
  }

  async disableNotifications() {
    localStorage.setItem(notificationsKey, 'off')
    const registration = await navigator.serviceWorker.getRegistration()
    await (await registration?.pushManager.getSubscription())?.unsubscribe()
    await this.savePush(undefined)
  }

  /**
   * On unless someone turned them off. The phone itself asks, and only after a
   * tap, so this runs from the first one once there is a chat to hear about.
   */
  defaultNotifications() {
    if (this.snap.phase !== 'ready' || !this.engines.size || this.notifications() !== 'off' || notificationsLater.get()) return
    if (localStorage.getItem(notificationsKey) === 'off') return
    void this.enableNotifications().catch(() => undefined)
  }

  private async subscribePush() {
    const { pushManager } = await navigator.serviceWorker.ready
    const vapid = this.self.push?.vapid ?? await newVapid()
    // A leftover subscription is tied to a key we no longer have.
    const old = await pushManager.getSubscription()
    if (old && old.endpoint !== this.self.push?.endpoint) await old.unsubscribe()
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(vapid.pub) as Uint8Array<ArrayBuffer> })
    const key = (name: PushEncryptionKeyName) => toB64u(new Uint8Array(sub.getKey(name)!))
    await this.savePush({ endpoint: sub.endpoint, p256dh: key('p256dh'), auth: key('auth'), vapid })
  }

  private async savePush(push: SelfRecord['push']) {
    this.self = { ...this.self, push }
    await this.store.saveSelf(this.self)
    for (const box of this.mailboxes.values()) box.repush()
    this.publish()
  }

  /** The whole way round: through the forwarder and push service, back to this device. */
  async testNotification(): Promise<'sent' | 'refused'> {
    const sub = this.self.push!
    const status = await forwardPush(pushOrigin!, sub.endpoint, await vapidHeader(sub, location.origin),
      await encryptPush(sub, utf8(JSON.stringify({ test: true }))))
    if (status === 429 || status >= 500) throw Error('Push service busy')
    return status < 300 ? 'sent' : 'refused'
  }

  private checking = false
  /**
   * Browsers can drop a subscription at any time, and nobody can reach this
   * device until a new one is announced. So look on every return to the app,
   * and also when the phone allows notifications but none was ever set up.
   */
  private async checkPush() {
    if (this.checking || this.enabling || this.snap.phase !== 'ready' || !this.notifications()) return
    this.checking = true
    try {
      if (Notification.permission !== 'granted') {
        if (this.self.push) await this.savePush(undefined)
        return
      }
      if (!this.self.push && (!this.engines.size || localStorage.getItem(notificationsKey) === 'off' || notificationsLater.get())) return
      const registration = await navigator.serviceWorker.ready
      const current = await registration.pushManager.getSubscription()
      // Chrome on Android does this to every site while its own notifications are off, and never says so.
      if (this.self.push && !current && /Android/.test(navigator.userAgent)) localStorage.setItem(lostKey, '1')
      if (!this.self.push || current?.endpoint !== this.self.push.endpoint) await this.subscribePush()
    } finally {
      this.checking = false
    }
  }

  /** The app is open but hidden, so the sender's device saw us receive this and won't notify us. */
  private async noticeLive(id: string, e: StoredEvent) {
    if (document.visibilityState === 'visible' || this.notifications() !== 'on' || !e.inner ||
        !notifies(e.inner) || this.engines.get(id)?.isBarred(e.from)) return
    if (![undefined, this.self.identity.publicKey].includes(addressee(e.inner))) return
    await this.refreshView(id)
    if (!callsFor(this.views.get(id), e.id, this.self.identity.publicKey)) return
    const view = this.views.get(id)
    const name = (view && personIn(view, e.from))?.name ?? 'Someone'
    await showNotice(await navigator.serviceWorker.ready, id, name,
      (view?.members.length ?? 0) > 2 && view?.hasExplicitTitle ? view.title : undefined, describe(e.inner), e.id)
  }

  clearNotifications(id: string) {
    void clearNotices(id).catch(() => undefined)
  }

  mailboxStatus(id: string) {
    return this.mailboxes.get(id)?.status
  }

  async toggleMailbox(id: string) {
    const engine = this.engines.get(id)
    if (!engine || !provider) return
    await engine.chooseMailbox(!this.offlineDelivery(id))
    await this.applyMailbox(id)
    this.publish()
  }

  private scheduleRefresh(roomId: string) {
    if (this.refreshTimers.has(roomId)) return
    this.refreshTimers.set(
      roomId,
      setTimeout(() => {
        this.refreshTimers.delete(roomId)
        void this.refreshView(roomId)
      }, 30)
    )
  }

  private async refreshView(roomId: string) {
    const engine = this.engines.get(roomId)
    if (!engine) return
    if (this.waitingMailbox.has(roomId) && !engine.recovering) {
      this.waitingMailbox.delete(roomId)
      void this.applyMailbox(roomId)
    }
    if (this.mailboxes.has(roomId) && (engine.out || this.mailKeys.get(roomId) !== keysOf(engine))) void this.applyMailbox(roomId)
    const online = new Set(engine.status().online.map((p) => p.pub))
    const view = buildRoomView(engine.getRoom(), await engine.events(), engine.localDevice.person, online, this.views.get(roomId))
    if (!this.engines.has(roomId)) return
    this.views.set(roomId, view)
    await this.readAsks(view)
    this.publish()
  }

  // --------------------------------------------------------- who is in it

  private asks = new Map<string, ChatAsk>()
  private answered: string[] = JSON.parse(localStorage.getItem(answeredKey) ?? '[]') as string[]

  private async readAsks(view: RoomView) {
    for (const { id, from, box } of view.asks) {
      if (this.asks.has(id) || this.answered.includes(id)) continue
      this.answered.push(id) // decided below, and unreadable ones only need trying once
      const text = await openBox(view.id, 'invite', this.self.identity, box)
      let raw: unknown
      try { raw = JSON.parse(text ?? '') } catch { continue }
      if (!isChatInvite(raw)) continue
      const invite: Invite = { secret: raw.s, roomId: raw.r, lamport: raw.l }
      if (raw.c) invite.creator = raw.c
      if (raw.t) invite.title = raw.t
      const name = view.members.find(m => m.pub === from)?.name
      if (name) invite.inviterName = name
      // Only the newest for each chat.
      for (const [old, ask] of this.asks) if (ask.invite.roomId === raw.r) this.asks.delete(old)
      this.asks.set(id, { id, via: view.id, from: name ?? 'Someone', title: raw.t, invite })
    }
  }

  /** Join the chat, or not. Asked once either way. */
  async answer(id: string, yes: boolean) {
    const ask = this.asks.get(id)
    if (!ask) return
    const saved = JSON.parse(localStorage.getItem(answeredKey) ?? '[]') as string[]
    localStorage.setItem(answeredKey, JSON.stringify([...saved, id].slice(-500)))
    this.asks.delete(id)
    if (yes) return this.joinInvite(ask.invite, true)
    this.publish()
  }

  /** Everything someone needs to join this chat now. */
  inviteFor(roomId: string): Invite | undefined {
    const engine = this.engines.get(roomId)
    if (!engine || engine.out) return
    const { secret, creator, keys, start, lamport } = engine.getRoom()
    const invite: Invite = { secret, inviterName: this.self.profile.name }
    const view = this.views.get(roomId)
    if (view?.hasExplicitTitle) invite.title = view.title
    if (creator ?? view?.creator) invite.creator = creator ?? view?.creator
    if (keys || start) Object.assign(invite, { roomId, lamport })
    return invite
  }

  /** People from our other chats who aren't in this one. Reached through the smallest chat we share. */
  contacts(roomId: string): Contact[] {
    const here = new Set(this.views.get(roomId)?.members.map(m => m.pub))
    const found = new Map<string, Contact>()
    for (const view of [...this.views.values()].sort((a, b) => a.members.length - b.members.length)) {
      const engine = this.engines.get(view.id)
      if (view.id === roomId || view.out || engine?.recovering) continue
      for (const { pub, name, emoji, color, isSelf } of view.members)
        if (!isSelf && !here.has(pub) && !found.has(pub)) found.set(pub, { pub, name, emoji, color, via: view.id })
    }
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * Before an admin changes anything: hear what other admins did first, or two
   * changes made days apart would compete.
   */
  async manage<T>(roomId: string, work: (engine: RoomEngine) => Promise<T>): Promise<T> {
    const engine = this.engines.get(roomId)
    if (!engine) throw Error('This chat isn’t open.')
    if (!this.offlineDelivery(roomId) || !provider) {
      // Nothing would pass it on, so we'd end up in the chat by ourselves.
      if (!engine.status().peerCount && (this.views.get(roomId)?.members.length ?? 0) > 1) throw Error('alone')
      return work(engine)
    }
    let heard = false
    for (let key = '', i = 0; navigator.onLine && key !== engine.getRoom().secret && i < 8; i++) {
      key = engine.getRoom().secret
      // A new key means another address to read.
      await this.applyMailbox(roomId)
      heard = await this.mailboxes.get(roomId)?.latest() ?? false
    }
    if (!heard && !engine.status().peerCount) throw Error('offline')
    return work(engine)
  }

  async addPerson(roomId: string, person: Contact) {
    await this.manage(roomId, engine => this.sendInvite(engine, person))
  }

  private async sendInvite(engine: RoomEngine, { pub, name, via }: Contact) {
    const { roomId } = engine
    if (this.views.get(roomId)?.admin) await engine.addMember(pub, name)
    const { secret, title, creator } = this.inviteFor(roomId)!
    const invite: ChatInvite = { s: secret, r: roomId, l: engine.getRoom().lamport }
    if (creator) invite.c = creator
    if (title) invite.t = title
    await this.engines.get(via)!.sendInvite(pub, invite)
  }

  engine(roomId: string): RoomEngine | undefined {
    return this.engines.get(roomId)
  }

  async createRoom(title?: string): Promise<{ roomId: string; secret: string }> {
    const secret = newRoomSecret()
    const room = await this.newRoomRecord(secret)
    room.creator = this.self.identity.publicKey
    await this.store.putRoom(room)
    const engine = await this.startRoom(room)
    if (title?.trim()) await engine.setTitle(title.trim())
    return { roomId: room.id, secret }
  }

  /** Join from an invite. Returns the room id (existing rooms are just opened). */
  async joinInvite(invite: Invite, sure = false): Promise<string> {
    const topic = await roomIdFromSecret(invite.secret)
    const roomId = invite.roomId ?? topic
    const existing = this.engines.get(roomId)
    if (existing && !existing.out) {
      // We may just not have heard of the change yet.
      if (!await existing.knows(invite.secret)) await Promise.all([this.mailboxes.get(roomId), ...(this.oldBoxes.get(roomId) ?? [])].map(box => box?.latest(4000)))
      if (await existing.knows(invite.secret)) return roomId
      if (!existing.out && !sure) {
        // It could be anyone's key, so never take it from a link without asking.
        this.relinking = { ...invite, roomId }
        this.publish({ relink: { roomId, title: this.views.get(roomId)?.title ?? 'this chat' } })
        return roomId
      }
    }
    if (existing) return this.comeBack(existing, invite, topic)
    const room = await this.newRoomRecord(invite.secret)
    if (roomId !== topic) {
      room.id = roomId
      room.start = topic
      room.back = room.lamport = Math.min(invite.lamport ?? 0, LIMITS.lamportJump)
    }
    if (invite.creator) room.creator = invite.creator
    // A saved clock means this device already knows its own numbering here.
    if ((this.self.restored || this.self.handedOver) && !(await this.store.clock(roomId, this.self.identity.publicKey))?.seq) {
      room.recovering = 'syncing'
      // The other copy may have been in this chat. The relays know its recent numbers.
      if (this.self.handedOver && !this.self.restored && provider && (this.self.settings.offlineDelivery ?? true)) {
        room.handoverAt = Date.now()
        room.mailbox = { provider, after: 0 }
      }
    }
    if (invite.title) room.inviteTitle = invite.title
    if (invite.inviterName) room.inviterName = invite.inviterName
    await this.store.putRoom(room)
    await this.startRoom(room)
    return roomId
  }

  private relinking?: Invite & { roomId: string }
  async answerRelink(yes: boolean) {
    const invite = this.relinking
    this.relinking = undefined
    this.publish({ relink: undefined })
    if (yes && invite) await this.joinInvite(invite, true)
  }

  /** Let back into a chat we were removed from, or missed too much of to follow. */
  private async comeBack(engine: RoomEngine, invite: Invite, topic: string) {
    const { out: _out, ...room } = engine.getRoom()
    // An old link, from before we were removed.
    if (await engine.knows(invite.secret)) return room.id
    this.closeMailbox(room.id)
    this.engines.delete(room.id)
    await engine.stop()
    room.lamport = Math.max(room.lamport, Math.min(invite.lamport ?? 0, room.lamport + LIMITS.lamportJump))
    await this.store.putRoom({ ...room, keys: [...(room.keys ?? []), room.secret].filter(k => k !== invite.secret).slice(-LIMITS.oldKeys), secret: invite.secret,
      start: topic, back: room.lamport, changed: Date.now(),
      pushSent: room.pushSent && { ...room.pushSent, ts: 0 }, claimSent: undefined })
    await this.startRoom((await this.store.getRoom(room.id))!)
    return room.id
  }

  private async newRoomRecord(secret: string): Promise<RoomRecord> {
    const now = Date.now()
    return {
      id: await roomIdFromSecret(secret),
      secret,
      createdAt: now,
      lastActivity: now,
      seq: 0,
      lamport: 0,
      lastReadAt: now,
    }
  }

  async deleteRoom(roomId: string) {
    const engine = this.engines.get(roomId)
    await this.mailboxes.get(roomId)?.withdraw()
    this.closeMailbox(roomId)
    this.clearNotifications(roomId)
    this.engines.delete(roomId)
    this.views.delete(roomId)
    await engine?.stop()
    await this.store.deleteRoom(roomId)
    this.publish()
  }

  // ------------------------------------------------------ profile/settings

  async updateProfile(profile: Profile) {
    this.self = { ...this.self, profile, profileAt: Date.now() }
    await this.store.saveSelf(this.self)
    this.publish()
    await Promise.all([...this.engines.values()].filter((e) => !e.recovering && !e.out).map((e) => e.publishProfile()))
  }

  async updateSettings(settings: Settings) {
    this.self = { ...this.self, settings }
    await this.store.saveSelf(this.self)
    await Promise.all([...this.engines.keys()].map((id) => this.applyMailbox(id)))
    this.publish()
  }

  private transferStore(phase: Phase) {
    if (!(this.store instanceof IdbStore) || this.snap.phase !== phase)
      throw Error('Chat transfers require an active tab and local storage.')
    return this.store
  }

  async pairingCode() {
    const db = this.transferStore('ready')
    if (this.engines.size) throw Error('This app already has rooms.')
    return (await db.receiver()).code
  }

  async pauseForMove(code: string) {
    ownerKey(this.self)
    try { await receiverKey(code) }
    catch { throw Error('Paste the complete pairing code from your empty app.') }
    const db = this.transferStore('ready')
    if (!this.engines.size) throw Error('There are no rooms to move.')
    this.publish({ phase: 'loading' })
    try {
      // Keep the Web Lock while draining pending writes and freezing this copy.
      await this.stopRooms()
      this.transferStore('loading')
      await db.pauseFor(code)
      this.publish({ phase: 'paused' })
    } catch {
      this.publish({ phase: 'error', error: 'Could not pause this browser. Reload to try again.' })
    }
  }

  async moveFile() {
    const db = this.transferStore('paused')
    const code = await db.pausedFor()
    if (!code) throw Error('The transfer is no longer active.')
    return makeTransfer(await db.exportChats(), code)
  }

  async cancelMove() {
    await this.transferStore('paused').cancelMove()
    this.reloadHome()
  }

  async receiveChats(file: File) {
    const db = this.transferStore('ready')
    if (this.engines.size) throw Error('This app already has rooms.')
    const receiver = await db.receiver()
    const data = await readTransfer(file, receiver)
    data.self.claim = newClaim()
    this.transferStore('ready')
    if (this.engines.size) throw Error('This app already has rooms.')
    this.publish({ phase: 'loading' })
    try {
      await db.installChats(receiver.code, data)
      this.reloadHome()
    } catch {
      this.publish({ phase: 'error', error: 'Could not install chats. Check free space and retry with the same file.' })
    }
  }

  private reloadHome() {
    history.replaceState(null, '', location.pathname + location.search + '#/')
    location.reload()
  }

  exportIdentity(): string {
    return JSON.stringify(
      { app: 'sotto', kind: 'identity-backup', v: 1, secretKey: ownerKey(this.self).secretKey, profile: this.self.profile },
      null,
      2
    )
  }

  /**
   * Replace this device's identity with a backup. Only allowed when no
   * conversations exist yet: reusing one identity on two active devices would
   * produce conflicting sequence numbers.
   */
  async importIdentity(backup: string) {
    if (this.engines.size > 0) throw new Error('Delete all chats on this device before restoring an identity.')
    const parsed = JSON.parse(backup) as { app?: string; secretKey?: string; profile?: Profile }
    if (parsed.app !== 'sotto' || typeof parsed.secretKey !== 'string') throw new Error('Not a Sotto backup.')
    const identity = identityFromSecret(parsed.secretKey)
    this.self = { ...this.self, identity, personKey: identity.publicKey, restored: true, claim: newClaim(), profile: parsed.profile ?? this.self.profile }
    await this.store.saveSelf(this.self)
    this.publish()
  }

  // --------------------------------------------------------------- storage

  async requestPersistence(): Promise<boolean> {
    const granted = (await navigator.storage?.persist?.()) ?? false
    await this.refreshStorageInfo()
    return granted
  }

  async refreshStorageInfo() {
    const persisted = (await navigator.storage?.persisted?.()) ?? null
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined)
    const storage: StorageInfo = { ...this.snap.storage, persisted }
    if (estimate?.usage !== undefined) storage.usageBytes = estimate.usage
    this.publish({ storage })
  }
}
