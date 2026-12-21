/**
 * AppController: glue between storage, one RoomEngine per conversation and the
 * React UI. Exposes an immutable snapshot for useSyncExternalStore.
 */
import { localDevice, ownerKey } from '../crypto/devices'
import { receiverKey } from '../crypto/transfer'
import { makeTransfer, readTransfer } from './transfer'
import type { Mailbox } from './mailbox'
import { provider } from './mailConfig'
import { generateIdentity, identityFromSecret } from '../crypto/identity'
import { newRoomSecret, roomIdFromSecret } from '../crypto/room'
import { RoomEngine, type EngineStatus } from '../messaging/engine'
import { buildRoomView, type RoomView } from '../messaging/view'
import type { TransportFactory } from '../network/transport'
import { IdbStore } from '../storage/idb'
import { MemoryStore } from '../storage/memory'
import type { Profile, RoomRecord, SelfRecord, Settings, Store } from '../storage/types'
import type { Invite } from './invite'
import { randomProfile } from './names'

export type Phase = 'loading' | 'ready' | 'other-tab' | 'taken-over' | 'paused' | 'error'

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
  isNewUser: boolean
  rooms: RoomView[]
  status: Record<string, EngineStatus>
  storage: StorageInfo
}

type Listener = () => void

const LOCK_NAME = 'sotto-active-tab'

export class AppController {
  private store!: Store
  private self!: SelfRecord
  private mailboxes = new Map<string, Mailbox>()
  private engines = new Map<string, RoomEngine>()
  private views = new Map<string, RoomView>()
  private listeners = new Set<Listener>()
  private refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private releaseLock: (() => void) | null = null
  private snap: Snapshot = {
    phase: 'loading',
    isNewUser: false,
    rooms: [],
    status: {},
    storage: { durable: false, persisted: null },
  }

  constructor(private transports: TransportFactory) {}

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
    this.snap = { ...this.snap, ...patch, rooms, status, self: this.self }
    this.listeners.forEach((l) => l())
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
    let isNewUser = false
    if (!self) {
      self = {
        identity: generateIdentity(),
        profile: randomProfile(),
        settings: { readReceipts: true },
        createdAt: Date.now(),
      }
      isNewUser = true
    }
    if (self.personKey === undefined) {
      self = { ...self, personKey: self.identity.publicKey }
      await this.store.saveSelf(self)
    }
    ownerKey(self)
    this.self = self
    const storage: StorageInfo = { durable, persisted: null }
    this.publish({ phase: 'loading', isNewUser, storage })

    if (this.store instanceof IdbStore && await this.store.pausedFor()) {
      this.publish({ phase: 'paused' })
      return
    }
    for (const room of await this.store.listRooms()) await this.startRoom(room)
    this.publish({ phase: 'ready' })

    window.addEventListener('online', this.resumeAll)
    document.addEventListener('visibilitychange', this.onVisibility)
    window.addEventListener('pageshow', this.resumeAll)
    void this.refreshStorageInfo()
  }

  private async stopRooms() {
    for (const timer of this.refreshTimers.values()) clearTimeout(timer)
    this.refreshTimers.clear()
    window.removeEventListener('online', this.resumeAll)
    document.removeEventListener('visibilitychange', this.onVisibility)
    window.removeEventListener('pageshow', this.resumeAll)
    for (const box of this.mailboxes.values()) box.stop()
    this.mailboxes.clear()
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
  }

  resumeAll = () => {
    for (const e of this.engines.values()) e.resume()
    for (const box of this.mailboxes.values()) box.resume()
  }

  // -------------------------------------------------------------- rooms

  private async startRoom(room: RoomRecord): Promise<RoomEngine> {
    const existing = this.engines.get(room.id)
    if (existing) return existing
    const engine = await RoomEngine.open(
      { store: this.store, getSelf: () => this.self, transports: this.transports },
      room
    )
    this.engines.set(room.id, engine)
    engine.subscribe(() => this.scheduleRefresh(room.id))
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
      if (engine.recovering) {
        this.waitingMailbox.add(id)
        return
      }
      const current = this.mailboxes.get(id)
      const { mailbox, mailboxChoice } = engine.getRoom()
      if (!this.offlineDelivery(id)) {
        current?.stop()
        this.mailboxes.delete(id)
        if (mailbox) await engine.configureMailbox()
      } else if (!current) {
        // Someone who turned it back on chose what stays direct. By default,
        // messages already waiting are exactly the ones worth queueing.
        if (mailbox?.provider !== provider) await engine.configureMailbox(provider, mailboxChoice === undefined)
        const { Mailbox } = await import('./mailbox')
        if (this.engines.get(id) !== engine || !this.offlineDelivery(id)) return
        this.mailboxes.set(id, new Mailbox(engine, localDevice(this.self).device, () => this.publish()))
      }
    }).catch(() => console.warn('Offline delivery could not start'))
    this.mailboxWork.set(id, work)
    return work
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
    const online = new Set(engine.status().online.map((p) => p.pub))
    const view = buildRoomView(engine.getRoom(), await engine.events(), engine.localDevice.person, online, this.views.get(roomId))
    if (!this.engines.has(roomId)) return
    this.views.set(roomId, view)
    this.publish()
  }

  engine(roomId: string): RoomEngine | undefined {
    return this.engines.get(roomId)
  }

  async createRoom(title?: string): Promise<{ roomId: string; secret: string }> {
    const secret = newRoomSecret()
    const room = await this.newRoomRecord(secret)
    await this.store.putRoom(room)
    const engine = await this.startRoom(room)
    if (title?.trim()) await engine.setTitle(title.trim())
    return { roomId: room.id, secret }
  }

  /** Join from an invite. Returns the room id (existing rooms are just opened). */
  async joinInvite(invite: Invite): Promise<string> {
    const roomId = await roomIdFromSecret(invite.secret)
    if (this.engines.has(roomId)) return roomId
    const room = await this.newRoomRecord(invite.secret)
    // A saved clock means this device already knows its own numbering here.
    if (this.self.restored && !(await this.store.clock(roomId, this.self.identity.publicKey))?.seq) room.recovering = 'syncing'
    if (invite.title) room.inviteTitle = invite.title
    if (invite.inviterName) room.inviterName = invite.inviterName
    await this.store.putRoom(room)
    await this.startRoom(room)
    return roomId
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
    this.mailboxes.get(roomId)?.stop()
    this.mailboxes.delete(roomId)
    this.engines.delete(roomId)
    this.views.delete(roomId)
    await engine?.stop()
    await this.store.deleteRoom(roomId)
    this.publish()
  }

  roomSecret(roomId: string): string | undefined {
    return this.engines.get(roomId)?.getRoom().secret
  }

  // ------------------------------------------------------ profile/settings

  async updateProfile(profile: Profile) {
    this.self = { ...this.self, profile }
    await this.store.saveSelf(this.self)
    this.publish({ isNewUser: false })
    await Promise.all([...this.engines.values()].filter((e) => !e.recovering).map((e) => e.publishProfile()))
  }

  dismissNewUser() {
    this.publish({ isNewUser: false })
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
    this.self = { ...this.self, identity, personKey: identity.publicKey, restored: true, profile: parsed.profile ?? this.self.profile }
    await this.store.saveSelf(this.self)
    this.publish({ isNewUser: false })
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
