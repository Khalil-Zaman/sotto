import { x25519 } from '@noble/curves/ed25519.js'
import { bufferSource, concatBytes, fromB64u, fromUtf8, randomBytes, toB64u, utf8 } from './encoding'
import type { Identity } from './identity'

async function derive(input: Uint8Array, room: string, label: string) {
  const material = await crypto.subtle.importKey('raw', bufferSource(input), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: bufferSource(fromB64u(room)), info: bufferSource(utf8('sotto/v2/' + label)),
  }, material, 256))
}

// Independent per-room inbox keys. Only the signed public key is published.
async function secret(identity: Identity, room: string) {
  return derive(fromB64u(identity.secretKey), room, 'inbox')
}
export async function inboxPublic(identity: Identity, room: string) {
  return toB64u(x25519.getPublicKey(await secret(identity, room)))
}

async function key(identity: Identity, room: string, other: string, from: string, to: string) {
  const shared = x25519.getSharedSecret(await secret(identity, room), fromB64u(other))
  const raw = await derive(shared, room, 'direct/' + from + '/' + to)
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptDirect(identity: Identity, room: string, to: string, inbox: string,
  caption: string, media: Uint8Array) {
  const iv = randomBytes(12)
  const k = await key(identity, room, inbox, identity.publicKey, to)
  const label = utf8(caption)
  const bytes = concatBytes(new Uint8Array([label.length >> 8, label.length & 255]), label, media)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bufferSource(iv) }, k, bufferSource(bytes))
  return concatBytes(iv, new Uint8Array(cipher))
}

export async function decryptDirect(identity: Identity, room: string, from: string, to: string,
  inbox: string, cipher: Uint8Array) {
  if (identity.publicKey !== from && identity.publicKey !== to) throw Error('Wrong snap recipient')
  const k = await key(identity, room, inbox, from, to)
  const bytes = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bufferSource(cipher.slice(0, 12)) }, k, bufferSource(cipher.slice(12))))
  const n = new DataView(bytes.buffer).getUint16(0)
  if (n > 960 || n + 2 >= bytes.length) throw Error('Invalid media')
  const caption = fromUtf8(bytes.subarray(2, n + 2))
  if (caption.length > 240) throw Error('Invalid caption')
  return { caption, bytes: bytes.subarray(n + 2) }
}
