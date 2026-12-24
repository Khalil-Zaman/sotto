/**
 * Wire and storage schema, protocol 3 with v1 and v2 events.
 *
 * Two layers:
 *  - SealedEvent: what peers store and forward. Only {v, id, r, n, c} are
 *    readable without the room key. The id is a hash of the ciphertext, so any
 *    peer can de-duplicate and relay without decrypting.
 *  - InnerEvent: the signed plaintext inside the ciphertext. Sender, sequence
 *    number, clocks, type and payload are all hidden from non-members.
 *
 * Every value that arrives from a peer goes through one of the validators in
 * this file before anything else looks at it.
 */
import { isB64u } from '../crypto/encoding'

export const PROTOCOL_VERSION = 3 as const
export const SNAP_LIFETIME_MS = 86_400_000

export const LIMITS = {
  /** Max characters of chat text. */
  textChars: 4000,
  /** Max base64url characters of a private opening receipt. */
  boxChars: 600,
  partChars: 15000,
  parts: 96,
  displayNameChars: 40,
  roomTitleChars: 60,
  emojiChars: 16,
  /** Max ids in one receipt event or ack frame. */
  idsPerList: 500,
  /** Max sealed events in one 'ev' frame. */
  eventsPerFrame: 100,
  /** Max sealed ciphertext length (base64url chars) for one event. */
  ciphertextChars: 24_000,
  /** Max distinct senders in a sync summary. */
  summarySenders: 256,
  /** Max people a chat's new key can be sealed to in one event. */
  keyBoxes: 90,
  /** Max earlier keys a chat remembers. */
  oldKeys: 64,
  /** Max explicit sequence numbers per sender in a summary. */
  summaryExtras: 512,
  /** Max bytes of one inbound frame (enforced by the transport). */
  frameBytes: 1_000_000,
  /** Events stored per room before the oldest become tombstones. */
  eventsPerRoom: 20_000,
  /** Reject events claiming to be from further in the future than this. */
  futureSkewMs: 60 * 60 * 1000,
  /** Reject events whose Lamport clock leaps further than this past ours. */
  lamportJump: 2 ** 40,
  /** Largest gap a peer's summary may claim in a restored identity's own numbering. */
  seqJump: 1_000_000,
} as const

export type EventType = 'chat' | 'reaction' | 'receipt' | 'profile' | 'room' | 'part' | 'snap' | 'opened' | 'thread' | 'inbox' | 'admin'

export const formats = ['image/jpeg', 'audio/webm', 'audio/mp4', 'audio/ogg', 'video/webm', 'video/mp4'] as const
export const modes = ['once', 'ten', 'day', 'keep', 'story', 'draw', 'caption', 'hunt'] as const
export type Mode = typeof modes[number]
export type Format = typeof formats[number]
export interface SnapBody {
  to?: string
  /** Direct payload format. 3 = forward secret (see crypto/direct.ts). Absent = legacy format 2. */
  enc?: 3
  parts: string[]
  mode: Mode
  mime: Format
  caption: string
  replyTo?: string
}
export interface ThreadBody { root: string; text: string; award?: string }

/**
 * Running a chat. Which of these count is decided in messaging/admin.ts by
 * replaying them in order: only an admin's do, apart from 'invite'.
 */
export type AdminBody =
  /**
   * A new key for the chat, sealed to everyone who stays. Written under the old
   * key, because that is the one everyone has. base and next name the two keys.
   */
  | { op: 'key'; base: string; next: string; boxes: Record<string, string>; remove?: string[]; lock?: true }
  /** First thing written under a new key: the one before it, so newcomers can read what came earlier. */
  | { op: 'prev'; secret: string }
  | { op: 'open' }
  | { op: 'admin'; who: string; on: boolean }
  | { op: 'add'; who: string; name: string }
  /** An invitation to another chat, readable only by `who`. */
  | { op: 'invite'; who: string; box: string }

export function versionFor(type: EventType) {
  return type === 'inbox' || type === 'part' || type === 'snap' || type === 'opened' || type === 'thread' || type === 'admin' ? 2 : 1
}

export interface ChatBody {
  text: string
  /** id of the message being quoted */
  replyTo?: string
}
export interface ReactionBody {
  /** id of the message reacted to */
  target: string
  emoji: string
  /** false removes the sender's reaction */
  on: boolean
}
export interface ReceiptBody {
  delivered: string[]
  read: string[]
}
export interface ProfileBody {
  name: string
  emoji: string
  color: string
}
export interface RoomBody {
  title: string
}

export interface BodyByType {
  /** fs: the key is a random, rotating format 3 inbox key rather than the legacy derived one. */
  inbox: { key: string; fs?: true }
  snap: SnapBody
  part: { data: string }
  /** target: public opening. box: a direct payload, readable only by the snap's sender, naming the target. */
  opened: { target: string } | { box: string }
  thread: ThreadBody
  admin: AdminBody
  chat: ChatBody
  reaction: ReactionBody
  receipt: ReceiptBody
  profile: ProfileBody
  room: RoomBody
}

export interface InnerEvent<T extends EventType = EventType> {
  v: 1 | 2
  type: T
  /** room id this event belongs to (also bound as AES-GCM associated data) */
  room: string
  /** sender's Ed25519 public key, base64url */
  from: string
  /** per-sender, per-room sequence number, starting at 1 */
  seq: number
  /** Lamport clock, for causal ordering */
  lamport: number
  /** sender's wall clock (ms); display only, never trusted for ordering */
  ts: number
  /** optional expiry (ms since epoch); expired events are deleted everywhere */
  exp?: number
  body: BodyByType[T]
}

export interface SignedInner {
  e: InnerEvent
  sig: string
}

export interface SealedEvent {
  v: 1 | 2
  /** base64url(SHA-256(nonce || ciphertext))[0..16 bytes] */
  id: string
  /** room id */
  r: string
  /** AES-GCM nonce, 12 bytes base64url */
  n: string
  /** AES-GCM ciphertext of canonical JSON SignedInner, base64url */
  c: string
}

/** What a peer holds for one sender: everything up to c, plus the listed extras. */
export interface SenderCursor {
  c: number
  x?: number[]
}
export type Summary = Record<string, SenderCursor>

/** A room-scoped delegation. Only the person key can issue one. */
export interface DeviceCertificate {
  v: 3
  person: string
  device: string
  room: string
  sig: string
}

/** Signed proof of support for device identities, scoped to a transport session. */
export interface DeviceHello {
  t: 'device'
  v: 3
  from: string
  ts: number
  sig: string
}

export type Frame =
  | DeviceHello
  /** Optional capability. A legacy peer ignores this frame. */
  | { t: 'caps'; v: 2 }
  /** Presence: proves which identity is behind a transport peer id. */
  | { t: 'hello'; from: string; ts: number; sig: string }
  /** "Here is what I have; send me what I'm missing." */
  | { t: 'sum'; s: Summary }
  /** Sealed events. s=1 marks a reply to a summary (sync batch). */
  | { t: 'ev'; e: SealedEvent[]; s?: 1 }
  /** End of a sync reply. */
  | { t: 'sd'; n: number }
  /** "I have stored these ids." Drives the 'sent' state. */
  | { t: 'ack'; ids: string[] }
  /** Ephemeral typing indicator. Never stored. */
  | { t: 'typ'; on: boolean }

// ---------------------------------------------------------------- validators

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max
const isStr = (v: unknown, max: number, min = 0): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max
const hasOnlyKeys = (o: Obj, allowed: readonly string[]) => Object.keys(o).every((k) => allowed.includes(k))

export const isEventId = (v: unknown): v is string => isB64u(v, 16)
export const isRoomId = (v: unknown): v is string => isB64u(v, 16)
const isPub = (v: unknown): v is string => isB64u(v, 32)
const isSig = (v: unknown): v is string => isB64u(v, 64)
const isIdList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= LIMITS.idsPerList && v.every(isEventId)

/** A colour token from the fixed palette, or a #rrggbb hex. */
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)

/** Single grapheme-ish emoji: short, no control chars, no ASCII letters/digits. */
export function isEmoji(v: unknown): v is string {
  if (!isStr(v, LIMITS.emojiChars, 1)) return false
  if (/[\u0000-\u001f\u007f<>&"'`A-Za-z0-9]/.test(v)) return false
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(v)
}

/** X25519 key, nonce, tag and a chat key written as 43 characters (crypto/box.ts). */
const KEY_BOX_BYTES = 32 + 12 + 16 + 43

const cleanText = (v: string) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)

function validBody(type: EventType, body: unknown): boolean {
  if (!isObj(body)) return false
  switch (type) {
    case 'inbox':
      return hasOnlyKeys(body, ['key', 'fs']) && isPub(body.key) && (body.fs === undefined || body.fs === true)
    case 'part':
      return hasOnlyKeys(body, ['data']) && isStr(body.data, LIMITS.partChars, 2) &&
        body.data.length % 4 !== 1 && isB64u(body.data)
    case 'admin':
      switch (body.op) {
        case 'key': {
          const boxes = isObj(body.boxes) ? Object.entries(body.boxes) : []
          return hasOnlyKeys(body, ['op', 'base', 'next', 'boxes', 'remove', 'lock']) && isRoomId(body.base) &&
            isRoomId(body.next) && body.base !== body.next && boxes.length > 0 && boxes.length <= LIMITS.keyBoxes &&
            boxes.every(([pub, box]) => isPub(pub) && isB64u(box, KEY_BOX_BYTES)) &&
            (body.lock === undefined || body.lock === true) &&
            (body.remove === undefined || (Array.isArray(body.remove) && body.remove.length > 0 &&
              body.remove.length <= LIMITS.keyBoxes && body.remove.every(isPub)))
        }
        case 'prev': return hasOnlyKeys(body, ['op', 'secret']) && isB64u(body.secret, 32)
        case 'open': return hasOnlyKeys(body, ['op'])
        case 'admin': return hasOnlyKeys(body, ['op', 'who', 'on']) && isPub(body.who) && typeof body.on === 'boolean'
        case 'add': return hasOnlyKeys(body, ['op', 'who', 'name']) && isPub(body.who) &&
          isStr(body.name, LIMITS.displayNameChars, 1) && cleanText(body.name)
        case 'invite': return hasOnlyKeys(body, ['op', 'who', 'box']) && isPub(body.who) &&
          isStr(body.box, 1400, 100) && isB64u(body.box)
      }
      return false
    case 'thread':
      return hasOnlyKeys(body, ['root', 'text', 'award']) && isEventId(body.root) &&
        isStr(body.text, 500, 1) && !!body.text.trim() && cleanText(body.text) &&
        (body.award === undefined || isEventId(body.award))
    case 'opened':
      return (hasOnlyKeys(body, ['target']) && isEventId(body.target)) ||
        (hasOnlyKeys(body, ['box']) && isStr(body.box, LIMITS.boxChars, 300) && isB64u(body.box))
    case 'snap':
      return hasOnlyKeys(body, ['parts', 'mime', 'mode', 'caption', 'replyTo', 'to', 'enc']) &&
        (body.enc === undefined || (body.enc === 3 && body.to !== undefined)) &&
        isIdList(body.parts) && body.parts.length > 0 && body.parts.length <= LIMITS.parts &&
        new Set(body.parts).size === body.parts.length && formats.some(x => x === body.mime) &&
        modes.some(x => x === body.mode) && isStr(body.caption, 240) && cleanText(body.caption) &&
        (body.to === undefined || (isPub(body.to) && body.caption === '' && ['once','ten','day','keep'].includes(String(body.mode)))) &&
        (!['draw', 'caption', 'hunt'].includes(String(body.mode)) || body.mime === 'image/jpeg') &&
        (body.replyTo === undefined || isEventId(body.replyTo))
    case 'chat':
      return (
        hasOnlyKeys(body, ['text', 'replyTo']) &&
        isStr(body.text, LIMITS.textChars, 1) &&
        cleanText(body.text) &&
        body.text.trim().length > 0 &&
        (body.replyTo === undefined || isEventId(body.replyTo))
      )
    case 'reaction':
      return (
        hasOnlyKeys(body, ['target', 'emoji', 'on']) &&
        isEventId(body.target) &&
        isEmoji(body.emoji) &&
        typeof body.on === 'boolean'
      )
    case 'receipt':
      return (
        hasOnlyKeys(body, ['delivered', 'read']) &&
        isIdList(body.delivered) &&
        isIdList(body.read) &&
        body.delivered.length + body.read.length > 0
      )
    case 'profile':
      return (
        hasOnlyKeys(body, ['name', 'emoji', 'color']) &&
        isStr(body.name, LIMITS.displayNameChars, 1) &&
        cleanText(body.name) &&
        body.name.trim().length > 0 &&
        isEmoji(body.emoji) &&
        isColor(body.color)
      )
    case 'room':
      return (
        hasOnlyKeys(body, ['title']) &&
        isStr(body.title, LIMITS.roomTitleChars) &&
        cleanText(body.title)
      )
  }
}

const EVENT_TYPES: readonly EventType[] = ['chat', 'reaction', 'receipt', 'profile', 'room', 'part', 'snap', 'opened', 'thread', 'inbox', 'admin']

export function isInnerEvent(v: unknown): v is InnerEvent {
  if (!isObj(v)) return false
  if (!hasOnlyKeys(v, ['v', 'type', 'room', 'from', 'seq', 'lamport', 'ts', 'exp', 'body'])) return false

  if (typeof v.type !== 'string' || !EVENT_TYPES.includes(v.type as EventType)) return false
  if (v.v !== versionFor(v.type as EventType)) return false
  if (!isRoomId(v.room) || !isPub(v.from)) return false
  if (!isInt(v.seq, 1) || !isInt(v.lamport, 1) || !isInt(v.ts, 0)) return false
  if (v.exp !== undefined && !isInt(v.exp, 0)) return false
  if (!validBody(v.type as EventType, v.body)) return false
  if (v.type === 'snap' && (v.body as SnapBody).to === v.from) return false
  if (v.type === 'admin') return v.exp === undefined // everyone has to be able to replay these
  if (v.type === 'snap' && ['once', 'ten', 'story', 'day'].includes((v.body as SnapBody).mode)) {
    return isInt(v.exp, v.ts + 1, v.ts + SNAP_LIFETIME_MS)
  }
  return true
}

export function isSignedInner(v: unknown): v is SignedInner {
  return isObj(v) && hasOnlyKeys(v, ['e', 'sig']) && isSig(v.sig) && isInnerEvent(v.e)
}

export function isSealedEvent(v: unknown): v is SealedEvent {
  return (
    isObj(v) &&
    hasOnlyKeys(v, ['v', 'id', 'r', 'n', 'c']) &&
    (v.v === 1 || v.v === 2) &&
    isEventId(v.id) &&
    isRoomId(v.r) &&
    isB64u(v.n, 12) &&
    isStr(v.c, LIMITS.ciphertextChars, 22) &&
    isB64u(v.c)
  )
}

function isSummary(v: unknown): v is Summary {
  if (!isObj(v)) return false
  const entries = Object.entries(v)
  if (entries.length > LIMITS.summarySenders) return false
  return entries.every(
    ([k, cur]) =>
      isPub(k) &&
      isObj(cur) &&
      hasOnlyKeys(cur, ['c', 'x']) &&
      isInt(cur.c, 0) &&
      (cur.x === undefined ||
        (Array.isArray(cur.x) && cur.x.length <= LIMITS.summaryExtras && cur.x.every((n) => isInt(n, 1))))
  )
}

export function isDeviceCertificate(v: unknown): v is DeviceCertificate {
  return isObj(v) && hasOnlyKeys(v, ['v', 'person', 'device', 'room', 'sig']) &&
    v.v === PROTOCOL_VERSION && isPub(v.person) && isPub(v.device) && v.person !== v.device &&
    isRoomId(v.room) && isSig(v.sig)
}

export function isDeviceHello(v: unknown): v is DeviceHello {
  return isObj(v) && hasOnlyKeys(v, ['t', 'v', 'from', 'ts', 'sig']) && v.t === 'device' &&
    v.v === PROTOCOL_VERSION && isPub(v.from) && isInt(v.ts) && isSig(v.sig)
}

export function parseFrame(v: unknown): Frame | null {
  if (!isObj(v) || typeof v.t !== 'string') return null
  switch (v.t) {
    case 'device':
      return isDeviceHello(v) ? v : null
    case 'caps':
      return hasOnlyKeys(v, ['t', 'v']) && v.v === 2 ? { t: 'caps', v: 2 } : null
    case 'hello':
      return hasOnlyKeys(v, ['t', 'from', 'ts', 'sig']) && isPub(v.from) && isInt(v.ts) && isSig(v.sig)
        ? (v as Frame)
        : null
    case 'sum':
      return hasOnlyKeys(v, ['t', 's']) && isSummary(v.s) ? (v as Frame) : null
    case 'ev':
      return hasOnlyKeys(v, ['t', 'e', 's']) &&
        Array.isArray(v.e) &&
        v.e.length >= 1 &&
        v.e.length <= LIMITS.eventsPerFrame &&
        (v.s === undefined || v.s === 1)
        ? (v as Frame) // individual events are validated one by one so one bad event can't drop a batch
        : null
    case 'sd':
      return hasOnlyKeys(v, ['t', 'n']) && isInt(v.n) ? (v as Frame) : null
    case 'ack':
      return hasOnlyKeys(v, ['t', 'ids']) && isIdList(v.ids) ? (v as Frame) : null
    case 'typ':
      return hasOnlyKeys(v, ['t', 'on']) && typeof v.on === 'boolean' ? (v as Frame) : null
    default:
      return null
  }
}

// Optional store-and-forward adapter. No changes to WebRTC frames or signed events.
export const maxBlobBytes = 2_400_000
export interface MailPacket {
  v: 1
  until: number
  event: SealedEvent
  file?: { hash: string; key: string; size: number }
}
const hex = (x: unknown, length: number): x is string =>
  typeof x === 'string' && x.length === length && /^[0-9a-f]+$/.test(x)

export function isMailPacket(x: unknown): x is MailPacket {
  if (!isObj(x) || !hasOnlyKeys(x, ['v', 'until', 'event', 'file']) || x.v !== 1 || !isInt(x.until, 1) || !isSealedEvent(x.event)) return false
  const f = x.file
  return f === undefined || (isObj(f) && hasOnlyKeys(f, ['key', 'size', 'hash']) && hex(f.hash, 64) && isB64u(f.key, 32) && isInt(f.size, 29, maxBlobBytes))
}

// Notification addresses travel in their own relay packet, not as events, so
// clients that predate them skip the packet and nothing else changes.
export interface PushSub {
  endpoint: string
  /** the browser's encryption key and secret for this subscription */
  p256dh: string
  auth: string
  /** the owner's VAPID pair, so members can send without any server key */
  vapid: { pub: string; key: string }
}
/** Where to notify one person. sub: null withdraws it. */
export interface PushNotice { from: string; ts: number; sub: PushSub | null; sig: string }
export interface PushPacket { v: 1; until: number; push: PushNotice }

export function isPushSub(x: unknown): x is PushSub {
  if (!isObj(x) || !hasOnlyKeys(x, ['endpoint', 'p256dh', 'auth', 'vapid']) || !isStr(x.endpoint, 1024, 10) ||
      !isB64u(x.p256dh, 65) || !isB64u(x.auth, 16) || !isObj(x.vapid) || !hasOnlyKeys(x.vapid, ['pub', 'key']) ||
      !isB64u(x.vapid.pub, 65) || !isB64u(x.vapid.key, 32)) return false
  // The forwarder decides which hosts it will contact.
  try { return /^https?:$/.test(new URL(x.endpoint).protocol) } catch { return false }
}
export function isPushNotice(x: unknown): x is PushNotice {
  return isObj(x) && hasOnlyKeys(x, ['from', 'ts', 'sub', 'sig']) && isPub(x.from) && isInt(x.ts, 1) &&
    isSig(x.sig) && (x.sub === null || isPushSub(x.sub))
}
/** Who a message is for, when that isn't everyone. */
export function addressee(inner: InnerEvent): string | undefined {
  if (inner.type === 'snap') return (inner.body as SnapBody).to
  const body = inner.body as AdminBody
  return inner.type === 'admin' && body.op === 'invite' ? body.who : undefined
}

/** What a direct invitation to another chat contains: the same as an invite link. */
export interface ChatInvite { s: string; r: string; l: number; c?: string; t?: string }
export function isChatInvite(x: unknown): x is ChatInvite {
  return isObj(x) && hasOnlyKeys(x, ['s', 'r', 'l', 'c', 't']) && isB64u(x.s, 32) && isRoomId(x.r) && isInt(x.l) &&
    (x.c === undefined || isPub(x.c)) && (x.t === undefined || (isStr(x.t, LIMITS.roomTitleChars) && cleanText(x.t)))
}

export function isPushPacket(x: unknown): x is PushPacket {
  return isObj(x) && hasOnlyKeys(x, ['v', 'until', 'push']) && x.v === 1 && isInt(x.until, 1) && isPushNotice(x.push)
}

/** "This copy of Sotto is the active one." Same packet rules as notification addresses. */
export interface ActiveClaim { from: string; id: string; ts: number; sig: string }
export interface ClaimPacket { v: 1; until: number; active: ActiveClaim }
export function isClaimPacket(x: unknown): x is ClaimPacket {
  if (!isObj(x) || !hasOnlyKeys(x, ['v', 'until', 'active']) || x.v !== 1 || !isInt(x.until, 1) || !isObj(x.active)) return false
  const a = x.active
  return hasOnlyKeys(a, ['from', 'id', 'ts', 'sig']) && isPub(a.from) && isB64u(a.id, 16) && isInt(a.ts, 1) && isSig(a.sig)
}

/** What an iPhone Home Screen app needs to continue as the same person. */
export interface Handover {
  v: 1
  at: number
  key: string
  profile: ProfileBody
  receipts: boolean
  offline?: boolean
  /** i: chat id, once its key has changed. c: who created it. */
  rooms: { s: string; q: number; l: number; t?: string; o?: boolean; i?: string; c?: string }[]
}
export function isHandover(x: unknown): x is Handover {
  const flag = (v: unknown) => v === undefined || typeof v === 'boolean'
  return isObj(x) && hasOnlyKeys(x, ['v', 'at', 'key', 'profile', 'receipts', 'offline', 'rooms']) && x.v === 1 &&
    isInt(x.at, 1) && isB64u(x.key, 32) && validBody('profile', x.profile) && typeof x.receipts === 'boolean' && flag(x.offline) &&
    Array.isArray(x.rooms) && x.rooms.length <= 200 && x.rooms.every(r => isObj(r) && hasOnlyKeys(r, ['s', 'q', 'l', 't', 'o', 'i', 'c']) &&
      isB64u(r.s, 32) && (r.i === undefined || isRoomId(r.i)) && (r.c === undefined || isPub(r.c)) && isInt(r.q) && isInt(r.l) && flag(r.o) && (r.t === undefined || (isStr(r.t, LIMITS.roomTitleChars) && cleanText(r.t))))
}

/**
 * Decrypted notification. `e` is the sealed message itself, left out when it
 * doesn't fit. `k` is the chat's current key sealed to the recipient, sent once
 * it has changed: their app may have been closed since.
 */
export interface PushPayload { r: string; n: string; t?: string; e?: SealedEvent; k?: string }
export function isPushPayload(x: unknown): x is PushPayload {
  return isObj(x) && hasOnlyKeys(x, ['r', 'n', 't', 'e', 'k']) && (x.k === undefined || isB64u(x.k, KEY_BOX_BYTES)) && isRoomId(x.r) && isStr(x.n, LIMITS.displayNameChars) && cleanText(x.n) &&
    (x.t === undefined || (isStr(x.t, LIMITS.roomTitleChars) && cleanText(x.t))) && (x.e === undefined || isSealedEvent(x.e))
}

export function isBundle(x: unknown, ids: string[], room: string): x is SealedEvent[] {
  return Array.isArray(x) && x.length === ids.length && x.length <= LIMITS.parts &&
    x.every((e, i) => isSealedEvent(e) && e.r === room && e.id === ids[i])
}

export interface RelayEvent {
  kind: number
  created_at: number
  pubkey: string
  tags: string[][]
  content: string
  id: string
  sig: string
}
export function isRelayEvent(x: unknown): x is RelayEvent {
  return isObj(x) && hex(x.id, 64) && hex(x.pubkey, 64) && hex(x.sig, 128) &&
    isInt(x.created_at) && isInt(x.kind, 0, 65535) && isStr(x.content, 36000, 38) && isB64u(x.content) &&
    Array.isArray(x.tags) && x.tags.length === 2 &&
    x.tags.every(t => Array.isArray(t) && t.length === 2 && t.every(s => isStr(s, 80)))
}

export function relayResponse(raw: unknown) {
  if (!isStr(raw, 40000)) return
  let msg: unknown
  try { msg = JSON.parse(raw) } catch { return }
  if (!Array.isArray(msg)) return
  if (msg[0] === 'OK' && hex(msg[1], 64) && typeof msg[2] === 'boolean')
    return { type: 'ok', id: msg[1], accepted: msg[2] } as const
  if (msg[1] !== 'mail') return
  if (msg[0] === 'EOSE') return { type: 'end' } as const
  if (msg[0] === 'CLOSED') return { type: 'closed' } as const
  if (msg[0] === 'EVENT' && isRelayEvent(msg[2])) return { type: 'event', event: msg[2] } as const
}

export function matchesUpload(x: unknown, hash: string, size: number) {
  return isObj(x) && x.sha256 === hash && x.size === size
}

// Local transfer containers are untrusted even after decryption. Live event
// bodies are rebuilt from their signed envelopes, never from exported JSON.
export function isChatTransfer(v: unknown): v is import('../storage/types').ChatTransfer & { v: 1; created: number } {
  if (!isObj(v) || v.v !== 1 || !isInt(v.created) || !isObj(v.self)) return false
  const self = v.self
  if (!isObj(self.identity) || !isPub(self.identity.publicKey) || !isB64u(self.identity.secretKey, 32) ||
      (self.personKey !== undefined && self.personKey !== self.identity.publicKey) ||
      !validBody('profile', self.profile) || !isInt(self.createdAt) || !isObj(self.settings) ||
      typeof self.settings.readReceipts !== 'boolean' ||
      !['undefined', 'boolean'].includes(typeof self.settings.offlineDelivery)) return false
  if (!Array.isArray(v.clocks) || !v.clocks.every(c => isObj(c) &&
      isRoomId(c.room) && isInt(c.seq) && isInt(c.lamport))) return false
  if (!Array.isArray(v.rooms) || !v.rooms.length || !v.rooms.every(r => isObj(r) &&
      isRoomId(r.id) && isB64u(r.secret, 32) && isInt(r.createdAt) && isInt(r.lastActivity) &&
      isInt(r.seq) && isInt(r.lamport) && isInt(r.lastReadAt) &&
      (r.inviteTitle === undefined || isStr(r.inviteTitle, LIMITS.roomTitleChars)) &&
      (r.inviterName === undefined || isStr(r.inviterName, LIMITS.displayNameChars)) &&
      (r.deviceSupport === undefined || (Array.isArray(r.deviceSupport) && r.deviceSupport.length <= LIMITS.summarySenders &&
        r.deviceSupport.every(p => isObj(p) && hasOnlyKeys(p, ['peer', 'hello']) &&
          isStr(p.peer, 256, 1) && isDeviceHello(p.hello)))) &&
      (r.inboxKeys === undefined || (Array.isArray(r.inboxKeys) && r.inboxKeys.every(k =>
        isObj(k) && isPub(k.pub) && isB64u(k.secret, 32) && isInt(k.created)))) &&
      (r.openedDirect === undefined || (Array.isArray(r.openedDirect) && r.openedDirect.every(o =>
        isObj(o) && isEventId(o.id) && isPub(o.by) && (o.exp === undefined || isInt(o.exp))))) &&
      (r.pushTargets === undefined || (Array.isArray(r.pushTargets) && r.pushTargets.length <= LIMITS.summarySenders &&
        r.pushTargets.every(isPushNotice))) &&
      (r.creator === undefined || isPub(r.creator)) && (r.start === undefined || isRoomId(r.start)) &&
      (r.keys === undefined || (Array.isArray(r.keys) && r.keys.length <= LIMITS.oldKeys && r.keys.every(k => isB64u(k, 32)))) &&
      (r.locked === undefined || r.locked === true) &&
      (r.people === undefined || (isObj(r.people) && Object.entries(r.people).every(([k, n]) => isPub(k) && isStr(n, LIMITS.displayNameChars)))) &&
      [r.back, r.out, r.changed].every(n => n === undefined || isInt(n)) &&
      (r.noticed === undefined || (isObj(r.noticed) && Object.entries(r.noticed).every(([k, t]) => isRoomId(k) && isInt(t)))) &&
      (r.mailboxChoice === undefined || typeof r.mailboxChoice === 'boolean') &&
      (r.recovering === undefined || r.recovering === 'syncing' || r.recovering === 'done') &&
      (r.inactive === undefined || (isObj(r.inactive) && Object.entries(r.inactive).every(([k, t]) => isPub(k) && isInt(t)))) &&
      (r.mailbox === undefined || (isObj(r.mailbox) && isStr(r.mailbox.provider, 2048) && isInt(r.mailbox.after))) &&
      (r.deletions === undefined || (Array.isArray(r.deletions) && r.deletions.every(d =>
        isObj(d) && hex(d.hash, 64) && isB64u(d.seed, 32) && isInt(d.until)))))) return false
  return Array.isArray(v.events) && v.events.every(e => isObj(e) && isEventId(e.id) && isRoomId(e.room) &&
    isPub(e.from) && isInt(e.seq, 1) && isInt(e.lamport, 1) && isInt(e.ts) && isInt(e.receivedAt) &&
    EVENT_TYPES.some(type => e.type === type) && (e.exp === undefined || isInt(e.exp)) &&
    (e.k === undefined || isRoomId(e.k)) && (e.acked === undefined || typeof e.acked === 'boolean') && (e.queuedUntil === undefined || isInt(e.queuedUntil)) &&
    e.inner === undefined && (e.gone === true ? e.sealed === undefined : e.gone === undefined && isSealedEvent(e.sealed)))
}
