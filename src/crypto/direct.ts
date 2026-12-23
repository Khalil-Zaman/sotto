import { x25519 } from '@noble/curves/ed25519.js'
import { bufferSource, concatBytes, fromB64u, fromUtf8, randomBytes, toB64u, utf8 } from './encoding'
import type { Identity } from './identity'

/**
 * Direct (one-recipient) payloads: private snaps and private opening receipts.
 *
 * Format 3 (forward secret). Each device keeps random per-room inbox keys,
 * rotates them daily and deletes them after a week, so a later device or backup
 * compromise can't open older payloads. Each payload has a fresh ephemeral key
 * and a fresh content key K:
 *
 *   header = recipientInbox(32) | senderInbox(32) | ephemeral(32)
 *   wrapR  = AES-GCM(HKDF(X25519(eph, recipientInbox)), K)   for the recipient
 *   wrapS  = AES-GCM(HKDF(senderInboxSecret), K)             so the sender can preview
 *   body   = AES-GCM(K, len(caption) | caption | media, aad = header)
 *   blob   = header | wrapR(60) | wrapS(60) | iv(12) | body
 *
 * Sender and recipient keys are bound into every HKDF label, so a member who
 * republishes someone else's payload under their own name can't get it opened.
 *
 * Format 2 (legacy): static X25519 between inbox keys derived from the device
 * seed. Still readable, never written.
 */

export interface InboxKey {
  /** base64url X25519 public key */
  pub: string
  /** base64url X25519 secret key */
  secret: string
  created: number
}

/** How often a device starts a new inbox key, and how long it keeps old ones. */
export const INBOX_ROTATE_MS = 86_400_000
export const INBOX_KEEP_MS = 8 * 86_400_000

export function newInboxKey(now: number): InboxKey {
  const secret = x25519.utils.randomSecretKey()
  return { pub: toB64u(x25519.getPublicKey(secret)), secret: toB64u(secret), created: now }
}

export async function derive(input: Uint8Array, room: string, label: string, extra: Uint8Array = new Uint8Array()) {
  const material = await crypto.subtle.importKey('raw', bufferSource(input), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: bufferSource(fromB64u(room)),
    info: bufferSource(concatBytes(utf8('sotto/v2/' + label), extra)),
  }, material, 256))
}

const aes = (raw: Uint8Array) => crypto.subtle.importKey('raw', bufferSource(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])

export async function seal(raw: Uint8Array, plain: Uint8Array, aad: Uint8Array = new Uint8Array()) {
  const iv = randomBytes(12)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bufferSource(iv), additionalData: bufferSource(aad) },
    await aes(raw), bufferSource(plain))
  return concatBytes(iv, new Uint8Array(cipher))
}

export async function open(raw: Uint8Array, sealed: Uint8Array, aad: Uint8Array = new Uint8Array()) {
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bufferSource(sealed.subarray(0, 12)), additionalData: bufferSource(aad) },
    await aes(raw), bufferSource(sealed.subarray(12))))
}

function frame(caption: string, media: Uint8Array) {
  const label = utf8(caption)
  return concatBytes(new Uint8Array([label.length >> 8, label.length & 255]), label, media)
}

function unframe(bytes: Uint8Array) {
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint16(0)
  if (n > 960 || n + 2 >= bytes.length) throw Error('Invalid media')
  const caption = fromUtf8(bytes.subarray(2, n + 2))
  if (caption.length > 240) throw Error('Invalid caption')
  return { caption, bytes: bytes.subarray(n + 2) }
}

const HEADER = 96
const WRAP = 60

export async function encryptDirect(room: string, from: string, to: string, recipientInbox: string,
  sender: InboxKey, caption: string, media: Uint8Array) {
  const eph = x25519.utils.randomSecretKey()
  const header = concatBytes(fromB64u(recipientInbox), fromB64u(sender.pub), x25519.getPublicKey(eph))
  const k = randomBytes(32)
  const pair = from + '/' + to
  const kR = await derive(x25519.getSharedSecret(eph, fromB64u(recipientInbox)), room, 'direct3/recipient/' + pair, header)
  const kS = await derive(fromB64u(sender.secret), room, 'direct3/sender/' + pair, header)
  return concatBytes(header, await seal(kR, k), await seal(kS, k), await seal(k, frame(caption, media), header))
}

/** Open a format 3 payload as its sender or its recipient, using whichever stored inbox key it names. */
export async function decryptDirect(room: string, self: string, from: string, to: string,
  keys: InboxKey[], blob: Uint8Array) {
  if (self !== from && self !== to) throw Error('Wrong snap recipient')
  if (blob.length <= HEADER + 2 * WRAP + 28) throw Error('Invalid media')
  const header = blob.subarray(0, HEADER)
  const recipientInbox = toB64u(header.subarray(0, 32))
  const senderInbox = toB64u(header.subarray(32, 64))
  const pair = from + '/' + to
  let wrapKey: Uint8Array
  let wrapped: Uint8Array
  if (self === to) {
    const mine = keys.find(k => k.pub === recipientInbox)
    if (!mine) throw Error('This snap used an inbox key this device no longer has')
    wrapKey = await derive(x25519.getSharedSecret(fromB64u(mine.secret), header.subarray(64, 96)), room, 'direct3/recipient/' + pair, header)
    wrapped = blob.subarray(HEADER, HEADER + WRAP)
  } else {
    const mine = keys.find(k => k.pub === senderInbox)
    if (!mine) throw Error('This snap used an inbox key this device no longer has')
    wrapKey = await derive(fromB64u(mine.secret), room, 'direct3/sender/' + pair, header)
    wrapped = blob.subarray(HEADER + WRAP, HEADER + 2 * WRAP)
  }
  const k = await open(wrapKey, wrapped)
  return unframe(await open(k, blob.subarray(HEADER + 2 * WRAP), header))
}

// ------------------------------------------------------------------ legacy

/** The inbox secret older versions derived from the device seed. */
export async function legacyInboxKey(identity: Identity, room: string): Promise<InboxKey> {
  const secret = await derive(fromB64u(identity.secretKey), room, 'inbox')
  return { pub: toB64u(x25519.getPublicKey(secret)), secret: toB64u(secret), created: 0 }
}

/**
 * Read a format 2 snap. `own` lists this device's inbox keys (legacy and
 * random), since an older sender used whichever key we had published last.
 */
export async function decryptLegacy(room: string, self: string, from: string, to: string,
  own: InboxKey[], other: string, cipher: Uint8Array) {
  if (self !== from && self !== to) throw Error('Wrong snap recipient')
  for (const mine of own) {
    try {
      const shared = x25519.getSharedSecret(fromB64u(mine.secret), fromB64u(other))
      const raw = await derive(shared, room, 'direct/' + from + '/' + to)
      return unframe(await open(raw, cipher))
    } catch { /* try the next key */ }
  }
  throw Error('Couldn’t open this snap')
}

/** Format 2 writer, kept only so tests can prove old snaps stay readable. */
export async function encryptLegacy(room: string, from: string, to: string, mine: InboxKey, other: string,
  caption: string, media: Uint8Array) {
  const shared = x25519.getSharedSecret(fromB64u(mine.secret), fromB64u(other))
  return seal(await derive(shared, room, 'direct/' + from + '/' + to), frame(caption, media))
}
