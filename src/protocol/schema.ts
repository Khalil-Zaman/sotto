/**
 * Wire and storage schema, version 1.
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

export const PROTOCOL_VERSION = 1 as const

export const LIMITS = {
  /** Max characters of chat text. */
  textChars: 4000,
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
  /** Max explicit sequence numbers per sender in a summary. */
  summaryExtras: 512,
  /** Max bytes of one inbound frame (enforced by the transport). */
  frameBytes: 1_000_000,
  /** Events stored per room before the oldest become tombstones. */
  eventsPerRoom: 20_000,
  /** Reject events claiming to be from further in the future than this. */
  futureSkewMs: 60 * 60 * 1000,
} as const

export type EventType = 'chat' | 'reaction' | 'receipt' | 'profile' | 'room'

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
  chat: ChatBody
  reaction: ReactionBody
  receipt: ReceiptBody
  profile: ProfileBody
  room: RoomBody
}

export interface InnerEvent<T extends EventType = EventType> {
  v: typeof PROTOCOL_VERSION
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
  v: typeof PROTOCOL_VERSION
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

export type Frame =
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

const cleanText = (v: string) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)

function validBody(type: EventType, body: unknown): boolean {
  if (!isObj(body)) return false
  switch (type) {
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

const EVENT_TYPES: readonly EventType[] = ['chat', 'reaction', 'receipt', 'profile', 'room']

export function isInnerEvent(v: unknown): v is InnerEvent {
  if (!isObj(v)) return false
  if (!hasOnlyKeys(v, ['v', 'type', 'room', 'from', 'seq', 'lamport', 'ts', 'exp', 'body'])) return false
  if (v.v !== PROTOCOL_VERSION) return false
  if (typeof v.type !== 'string' || !EVENT_TYPES.includes(v.type as EventType)) return false
  if (!isRoomId(v.room) || !isPub(v.from)) return false
  if (!isInt(v.seq, 1) || !isInt(v.lamport, 1) || !isInt(v.ts, 0)) return false
  if (v.exp !== undefined && !isInt(v.exp, 0)) return false
  return validBody(v.type as EventType, v.body)
}

export function isSignedInner(v: unknown): v is SignedInner {
  return isObj(v) && hasOnlyKeys(v, ['e', 'sig']) && isSig(v.sig) && isInnerEvent(v.e)
}

export function isSealedEvent(v: unknown): v is SealedEvent {
  return (
    isObj(v) &&
    hasOnlyKeys(v, ['v', 'id', 'r', 'n', 'c']) &&
    v.v === PROTOCOL_VERSION &&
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

export function parseFrame(v: unknown): Frame | null {
  if (!isObj(v) || typeof v.t !== 'string') return null
  switch (v.t) {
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
