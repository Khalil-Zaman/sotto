/**
 * Sealing something small to one person, by the identity key everyone in the
 * chat already knows: a chat's new key after someone is removed, or an
 * invitation to another chat.
 *
 *   box = ephemeral X25519(32) | iv(12) | AES-GCM(HKDF(X25519(eph, them)), plaintext)
 *
 * The room, purpose and recipient are bound into the key, so a box can't be
 * passed off as another kind or in another chat. It isn't signed: whoever
 * carries it (a signed event) says who it is from. Unlike a private snap it is
 * not forward secret, because it has to open however long the person was away.
 */
import { ed25519, x25519 } from '@noble/curves/ed25519.js'
import { derive, open, seal } from './direct'
import { concatBytes, fromB64u, fromUtf8, toB64u, utf8 } from './encoding'
import type { Identity } from './identity'

export type BoxPurpose = 'key' | 'invite' | 'push'
const info = (purpose: BoxPurpose, to: string) => `box/${purpose}/${to}`

export async function sealBox(room: string, purpose: BoxPurpose, to: string, text: string): Promise<string> {
  const eph = x25519.utils.randomSecretKey()
  const pub = x25519.getPublicKey(eph)
  const key = await derive(x25519.getSharedSecret(eph, ed25519.utils.toMontgomery(fromB64u(to))), room, info(purpose, to), pub)
  return toB64u(concatBytes(pub, await seal(key, utf8(text))))
}

/** undefined if it isn't for us, or has been altered. */
export async function openBox(room: string, purpose: BoxPurpose, me: Identity, box: string): Promise<string | undefined> {
  try {
    const bytes = fromB64u(box)
    const pub = bytes.slice(0, 32)
    const shared = x25519.getSharedSecret(ed25519.utils.toMontgomerySecret(fromB64u(me.secretKey)), pub)
    return fromUtf8(await open(await derive(shared, room, info(purpose, me.publicKey), pub), bytes.slice(32)))
  } catch {
    return undefined
  }
}
