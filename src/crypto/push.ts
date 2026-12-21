/**
 * Web Push from one browser to another. The sender encrypts to the recipient's
 * subscription (RFC 8291) and signs with the recipient's own VAPID key
 * (RFC 8292), which arrives with the subscription. The forwarder and the push
 * service therefore need no keys and can't read anything.
 */
import { sign, verify, type Identity } from './identity'
import { bufferSource, canonicalJson, concatBytes, fromB64u, randomBytes, toB64u, utf8 } from './encoding'
import type { PushNotice, PushSub } from '../protocol/schema'

const curve = (name: 'ECDH' | 'ECDSA') => ({ name, namedCurve: 'P-256' })

export async function newVapid(): Promise<PushSub['vapid']> {
  const pair = await crypto.subtle.generateKey(curve('ECDSA'), true, ['sign'])
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { pub: toB64u(pub), key: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d! }
}

/** Authorization header proving to the push service that this subscription's owner allowed us to send. */
export async function vapidHeader(sub: Pick<PushSub, 'endpoint' | 'vapid'>, subject: string, now = Date.now()) {
  const point = fromB64u(sub.vapid.pub)
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: sub.vapid.key, x: toB64u(point.slice(1, 33)), y: toB64u(point.slice(33)),
  }, curve('ECDSA'), false, ['sign'])
  const part = (x: object) => toB64u(utf8(JSON.stringify(x)))
  const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' +
    part({ aud: new URL(sub.endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bufferSource(utf8(body)))
  return `vapid t=${body}.${toB64u(new Uint8Array(sig))}, k=${sub.vapid.pub}`
}

/** Largest plaintext that fits the 4096-byte body every push service accepts. */
export const maxPushBytes = 4096 - 86 - 17

/** aes128gcm body, one record. `fixed` exists for the RFC test vector only. */
export async function encryptPush(sub: Pick<PushSub, 'p256dh' | 'auth'>, plain: Uint8Array,
  fixed?: { salt: Uint8Array; pair: CryptoKeyPair }) {
  if (plain.length > maxPushBytes) throw Error('Notification too large')
  const salt = fixed?.salt ?? randomBytes(16)
  const pair = fixed?.pair ?? await crypto.subtle.generateKey(curve('ECDH'), true, ['deriveBits'])
  const theirs = fromB64u(sub.p256dh)
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const shared = await crypto.subtle.deriveBits({
    name: 'ECDH', public: await crypto.subtle.importKey('raw', bufferSource(theirs), curve('ECDH'), false, []),
  }, pair.privateKey, 256)
  const hkdf = async (secret: Uint8Array, salted: Uint8Array, info: Uint8Array, bytes: number) =>
    new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: bufferSource(salted), info: bufferSource(info) },
      await crypto.subtle.importKey('raw', bufferSource(secret), 'HKDF', false, ['deriveBits']), bytes * 8))
  const root = await hkdf(new Uint8Array(shared), fromB64u(sub.auth), concatBytes(utf8('WebPush: info\0'), theirs, ours), 32)
  const key = await hkdf(root, salt, utf8('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(root, salt, utf8('Content-Encoding: nonce\0'), 12)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bufferSource(nonce) },
    await crypto.subtle.importKey('raw', bufferSource(key), 'AES-GCM', false, ['encrypt']),
    bufferSource(concatBytes(plain, Uint8Array.of(2))))
  // salt, record size 4096, key length 65, our public key
  return concatBytes(salt, Uint8Array.of(0, 0, 16, 0, 65), ours, new Uint8Array(cipher))
}

const noticeMessage = (room: string, { from, ts, sub }: Omit<PushNotice, 'sig'>) =>
  utf8(`sotto/push/v1\n${room}\n` + canonicalJson({ from, ts, sub }))

/** Tell a room where to reach us, or (null) to stop. Signed, so members can't redirect each other's. */
export function signNotice(identity: Identity, room: string, sub: PushSub | null, ts: number): PushNotice {
  const notice = { from: identity.publicKey, ts, sub }
  return { ...notice, sig: sign(identity, noticeMessage(room, notice)) }
}
export const verifyNotice = (room: string, notice: PushNotice) =>
  verify(notice.from, noticeMessage(room, notice), notice.sig)
