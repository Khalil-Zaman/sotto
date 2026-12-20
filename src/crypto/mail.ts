import { schnorr } from '@noble/curves/secp256k1.js'
import { bufferSource, concatBytes, fromB64u, fromUtf8, randomBytes, sha256, toB64u, utf8 } from './encoding'
import type { RelayEvent } from '../protocol/schema'

export const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
export const signingSeed = () => schnorr.utils.randomSecretKey()

export async function mailboxKeys(secret: string) {
  const root = await crypto.subtle.importKey('raw', bufferSource(fromB64u(secret)), 'HKDF', false, ['deriveBits'])
  const derive = async (purpose: string) => new Uint8Array(await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: bufferSource(utf8('sotto/mail/v1/' + purpose)),
  }, root, 256))
  return { tag: hex(await derive('tag')), key: await derive('key') }
}

const aes = (raw: Uint8Array) => crypto.subtle.importKey('raw', bufferSource(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])
export async function pack(value: unknown, key: Uint8Array) {
  const iv = randomBytes(12)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bufferSource(iv) }, await aes(key),
    bufferSource(utf8(JSON.stringify(value))))
  return concatBytes(iv, new Uint8Array(data))
}
export async function unpack(bytes: Uint8Array, key: Uint8Array): Promise<unknown> {
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bufferSource(bytes.slice(0, 12)) },
    await aes(key), bufferSource(bytes.subarray(12)))
  return JSON.parse(fromUtf8(new Uint8Array(data)))
}

const digest = (e: Omit<RelayEvent, 'sig' | 'id'>) =>
  sha256(utf8(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])))

export async function signRelay(kind: number, tags: string[][], content: string, seed: Uint8Array = signingSeed()): Promise<RelayEvent> {
  const e = { kind, tags, content, pubkey: hex(schnorr.getPublicKey(seed)), created_at: Math.floor(Date.now() / 1000) }
  const hash = await digest(e)
  return { ...e, id: hex(hash), sig: hex(schnorr.sign(hash, seed)) }
}

export async function verifyRelay(e: RelayEvent) {
  const hash = await digest(e)
  const bytes = (s: string) => Uint8Array.from(s.match(/../g)!, h => parseInt(h, 16))
  return e.id === hex(hash) && schnorr.verify(bytes(e.sig), hash, bytes(e.pubkey))
}

export async function fileAuth(server: string, hash: string, verb: 'upload' | 'delete', seed: string) {
  const event = await signRelay(24242, [['t', verb], ['x', hash], ['server', new URL(server).hostname],
    ['expiration', String(Math.floor(Date.now() / 1000) + 120)]], verb + ' encrypted file', fromB64u(seed))
  return 'Nostr ' + toB64u(utf8(JSON.stringify(event)))
}
