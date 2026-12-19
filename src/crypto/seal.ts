/**
 * Sealing and opening events.
 *
 *   seal:  sign(canonical(inner)) -> AES-256-GCM(roomKey, nonce, aad=room) -> id = H(nonce||ct)
 *   open:  check id -> decrypt -> validate schema -> check room binding -> verify signature
 *
 * Any failure returns a typed error rather than throwing, because malformed
 * input from peers is expected and must never break the receive loop.
 */
import {
  bufferSource,
  canonicalJson,
  concatBytes,
  fromB64u,
  fromUtf8,
  randomBytes,
  sha256,
  toB64u,
  utf8,
} from './encoding'
import { sign, verify, type Identity } from './identity'
import {
  isSignedInner,
  LIMITS,
  PROTOCOL_VERSION,
  type InnerEvent,
  type SealedEvent,
  type SignedInner,
} from '../protocol/schema'

const aadFor = (roomId: string) => utf8(`sotto/v${PROTOCOL_VERSION}/event/${roomId}`)
const sigMessage = (inner: InnerEvent) => utf8(`sotto/v${PROTOCOL_VERSION}/sig\n` + canonicalJson(inner))

export async function eventIdFor(nonce: Uint8Array, ciphertext: Uint8Array): Promise<string> {
  return toB64u((await sha256(concatBytes(nonce, ciphertext))).slice(0, 16))
}

export async function sealEvent(inner: InnerEvent, identity: Identity, encKey: CryptoKey): Promise<SealedEvent> {
  if (inner.from !== identity.publicKey) throw new Error('inner.from must be the signing identity')
  const signed: SignedInner = { e: inner, sig: sign(identity, sigMessage(inner)) }
  if (!isSignedInner(signed)) throw new Error('refusing to seal an invalid event')
  const nonce = randomBytes(12)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: bufferSource(nonce), additionalData: bufferSource(aadFor(inner.room)) },
      encKey,
      bufferSource(utf8(canonicalJson(signed)))
    )
  )
  const c = toB64u(ciphertext)
  if (c.length > LIMITS.ciphertextChars) throw new Error('event too large')
  return { v: PROTOCOL_VERSION, id: await eventIdFor(nonce, ciphertext), r: inner.room, n: toB64u(nonce), c }
}

export type OpenError = 'bad-id' | 'decrypt-failed' | 'bad-schema' | 'room-mismatch' | 'bad-signature'
export type OpenResult = { ok: true; inner: InnerEvent; sig: string } | { ok: false; error: OpenError }

export async function openEvent(sealed: SealedEvent, encKey: CryptoKey, expectedRoomId: string): Promise<OpenResult> {
  if (sealed.r !== expectedRoomId) return { ok: false, error: 'room-mismatch' }
  let nonce: Uint8Array
  let ciphertext: Uint8Array
  try {
    nonce = fromB64u(sealed.n)
    ciphertext = fromB64u(sealed.c)
  } catch {
    return { ok: false, error: 'bad-schema' }
  }
  if ((await eventIdFor(nonce, ciphertext)) !== sealed.id) return { ok: false, error: 'bad-id' }

  let plaintext: Uint8Array
  try {
    plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bufferSource(nonce), additionalData: bufferSource(aadFor(sealed.r)) },
        encKey,
        bufferSource(ciphertext)
      )
    )
  } catch {
    return { ok: false, error: 'decrypt-failed' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(fromUtf8(plaintext))
  } catch {
    return { ok: false, error: 'bad-schema' }
  }
  if (!isSignedInner(parsed)) return { ok: false, error: 'bad-schema' }
  if (parsed.e.room !== expectedRoomId) return { ok: false, error: 'room-mismatch' }
  if (!verify(parsed.e.from, sigMessage(parsed.e), parsed.sig)) return { ok: false, error: 'bad-signature' }
  return { ok: true, inner: parsed.e, sig: parsed.sig }
}

// ------------------------------------------------------------------ presence

const helloMessage = (roomId: string, transportPeerId: string, ts: number) =>
  utf8(`sotto/v${PROTOCOL_VERSION}/hello\n${roomId}\n${transportPeerId}\n${ts}`)

/**
 * Presence proof. Binds our identity to the transport-level peer id of this
 * session, so a hello can't be replayed from another connection.
 */
export function signHello(identity: Identity, roomId: string, ownTransportId: string, ts: number): string {
  return sign(identity, helloMessage(roomId, ownTransportId, ts))
}

export function verifyHello(publicKey: string, roomId: string, senderTransportId: string, ts: number, sig: string) {
  return verify(publicKey, helloMessage(roomId, senderTransportId, ts), sig)
}
