/**
 * Room keys. A room is defined by one random 32-byte secret, shared only in
 * the URL fragment of an invite link. Everything else is derived from it with
 * HKDF-SHA256 under separate labels, so the signalling password handed to
 * Trystero can never be used to decrypt messages and vice versa.
 */
import { bufferSource, fromB64u, isB64u, randomBytes, sha256, toB64u, utf8, concatBytes } from './encoding'

export const ROOM_SECRET_BYTES = 32

export interface RoomKeys {
  /** Public-ish room identifier (hash of the secret). Safe to show to relays. */
  roomId: string
  /** AES-256-GCM key for message envelopes. Non-extractable. */
  encKey: CryptoKey
  /** Password for Trystero's encrypted signalling. Independent of encKey. */
  signalPassword: string
}

export function newRoomSecret(): string {
  return toB64u(randomBytes(ROOM_SECRET_BYTES))
}

export const isRoomSecret = (value: unknown): value is string => isB64u(value, ROOM_SECRET_BYTES)

const LABEL_ROOM_ID = 'sotto/v1/room-id'
const LABEL_ENC = 'sotto/v1/enc'
const LABEL_SIGNAL = 'sotto/v1/signal'

export async function roomIdFromSecret(secret: string): Promise<string> {
  const digest = await sha256(concatBytes(utf8(LABEL_ROOM_ID), fromB64u(secret)))
  return toB64u(digest.slice(0, 16))
}

export async function deriveRoomKeys(secret: string): Promise<RoomKeys> {
  if (!isRoomSecret(secret)) throw new Error('invalid room secret')
  const ikm = await crypto.subtle.importKey('raw', bufferSource(fromB64u(secret)), 'HKDF', false, [
    'deriveKey',
    'deriveBits',
  ])
  const hkdf = (info: string) => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: new Uint8Array(32),
    info: bufferSource(utf8(info)),
  })
  const encKey = await crypto.subtle.deriveKey(hkdf(LABEL_ENC), ikm, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const signalBits = new Uint8Array(await crypto.subtle.deriveBits(hkdf(LABEL_SIGNAL), ikm, 256))
  return { roomId: await roomIdFromSecret(secret), encKey, signalPassword: toB64u(signalBits) }
}
