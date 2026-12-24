import type { Identity } from '../crypto/identity'
import type { InboxKey } from '../crypto/direct'
import type { DeviceHello, PushNotice, PushSub, EventType, InnerEvent, SealedEvent } from '../protocol/schema'

export interface Profile {
  name: string
  emoji: string
  color: string
}

export interface Settings {
  /** Send read receipts. Delivery receipts are always sent. */
  readReceipts: boolean
  /** Offline delivery for chats without their own choice. Missing means on. */
  offlineDelivery?: boolean
}

export interface SelfRecord {
  /** Stable public person ID. Missing in legacy profiles, where identity owns both roles. */
  personKey?: string
  /** Local signing key. On the original installation it also owns the person identity. */
  identity: Identity
  profile: Profile
  settings: Settings
  createdAt: number
  /** When the name and picture were last chosen, if known. */
  profileAt?: number
  /** Set once this copy has claimed to be the active one. Never leaves with a chat transfer. */
  claim?: { id: string; ts: number }
  /** Took over from another copy, by Home Screen icon or by taking back. */
  handedOver?: boolean
  /** Time in the newest claim that paused this copy. */
  claimSeen?: number
  /** Another copy took over at this time, so this one is paused. */
  moved?: number
  /** This browser's notification address. Never leaves with a chat transfer. */
  push?: PushSub
  /** Identity came from a backup, so rooms joined by link may already hold our events. */
  restored?: true
}

export interface Deletion {
  hash: string
  seed: string
  until: number
}

export interface RoomRecord {
  /** Last signed device capability per person, including offline members. */
  deviceSupport?: { peer: string; hello: DeviceHello }[]
  mailbox?: { provider: string; after: number }
  /** Offline delivery choice for this chat. Missing follows the setting. */
  mailboxChoice?: boolean
  deletions?: Deletion[]
  /** Continued from another copy at this time, whose recent events the relays still hold. */
  handoverAt?: number
  /** When this room last heard our claim. Never leaves with a chat transfer. */
  claimSent?: number
  /** Latest notification address from each member. */
  pushTargets?: PushNotice[]
  /** The address this room last got from us ('' = withdrawn). Never leaves with a chat transfer. */
  pushSent?: { endpoint: string; ts: number }
  /**
   * Set when a restored identity joins a room. 'syncing' blocks sending until a
   * member has told us which sequence numbers we already used.
   */
  recovering?: 'syncing' | 'done'
  /** Members this device stopped waiting for, with the time it did. Never shared. */
  inactive?: Record<string, number>
  id: string
  /** The chat's current key (base64url). The first one also gives the chat its id. */
  secret: string
  /** Earlier keys, oldest first: what was written under them is still there to read. */
  keys?: string[]
  /** Names the key we joined with, when that wasn't the first one. */
  start?: string
  /** Who made this chat, so whose word everything an admin does goes back to. Settled once. */
  creator?: string
  /** Clock at which we were let in, or let back in, before the history that says so arrived. */
  back?: number
  /** Removed, or left behind by a key change, at this time. Nothing more is sent or fetched. */
  out?: number
  /** When this device last changed keys here. The old address is still checked for a while. */
  changed?: number
  /** Names of the people in the chat, for the service worker. */
  people?: Record<string, string>
  /** Only admins can add people. Also for the service worker. */
  locked?: true
  /** When each key's address was last seen to hold the admin changes people coming back need. */
  noticed?: Record<string, number>
  createdAt: number
  /** last local activity, for sorting the conversation list */
  lastActivity: number
  /** last sequence number we used in this room */
  seq: number
  /** highest Lamport clock seen in this room */
  lamport: number
  /** local time the user last viewed the room */
  lastReadAt: number
  /** hint from the invite link, shown until the real title syncs */
  inviteTitle?: string
  inviterName?: string
  /**
   * Random per-room inbox keys for direct snaps, oldest first. Rotated daily
   * and deleted after INBOX_KEEP_MS, which is what makes direct snaps forward secret.
   */
  inboxKeys?: InboxKey[]
  /**
   * Direct snaps known to be opened, learned privately: we opened it, or its
   * recipient sent us (the sender) a private receipt. Dropped at the snap's expiry.
   */
  openedDirect?: OpenedDirect[]
}

export interface OpenedDirect {
  /** snap event id */
  id: string
  /** who opened it */
  by: string
  exp?: number
}

/**
 * One event as stored locally. A tombstone (gone=true) keeps only the
 * coordinates of an expired or pruned event, so sync treats it as "held" and
 * the content can never be re-imported from another peer.
 */
export interface StoredEvent {
  id: string
  room: string
  from: string
  seq: number
  lamport: number
  ts: number
  type: EventType
  receivedAt: number
  exp?: number
  /** Names the key it was written under, if not the chat's first. */
  k?: string
  sealed?: SealedEvent
  inner?: InnerEvent
  gone?: true
  /** own events only: at least one peer confirmed it stored this event */
  acked?: boolean
  queuedUntil?: number
}

export type RoomClock = Pick<RoomRecord, 'seq' | 'lamport'>

export interface Store {
  /** Retain only counters across deletion, scoped to this device identity. */
  clock(room: string, pub: string): Promise<RoomClock | undefined>
  /** Atomically advance counters, room metadata and (if supplied) an event. */
  commit(room: RoomRecord, pub: string, event?: StoredEvent): Promise<void>

  loadSelf(): Promise<SelfRecord | undefined>
  saveSelf(self: SelfRecord): Promise<void>

  listRooms(): Promise<RoomRecord[]>
  getRoom(id: string): Promise<RoomRecord | undefined>
  putRoom(room: RoomRecord): Promise<void>
  /** Removes the room and every event in it. */
  deleteRoom(id: string): Promise<void>

  getEvent(id: string): Promise<StoredEvent | undefined>
  putEvent(event: StoredEvent): Promise<void>
  roomEvents(roomId: string): Promise<StoredEvent[]>
  findBySenderSeq(roomId: string, from: string, seq: number): Promise<StoredEvent | undefined>
  markAcked(ids: string[]): Promise<string[]>
}

export interface ChatTransfer {
  self: SelfRecord
  rooms: RoomRecord[]
  events: StoredEvent[]
  clocks: (RoomClock & { room: string })[]
}
