/**
 * Long-lived device identity: an Ed25519 keypair (via @noble/curves, so it
 * behaves the same on every browser regardless of WebCrypto Ed25519 support).
 * The public key, base64url encoded, is the sender ID on every message.
 */
import { ed25519 } from '@noble/curves/ed25519.js'
import { fromB64u, isB64u, sha256, toB64u, utf8 } from './encoding'

export interface Identity {
  /** base64url Ed25519 public key (32 bytes) */
  publicKey: string
  /** base64url Ed25519 secret seed (32 bytes). Never leaves the device except via explicit export. */
  secretKey: string
}

export function generateIdentity(): Identity {
  const { secretKey, publicKey } = ed25519.keygen()
  return { publicKey: toB64u(publicKey), secretKey: toB64u(secretKey) }
}

export function identityFromSecret(secretKey: string): Identity {
  if (!isB64u(secretKey, 32)) throw new Error('invalid secret key')
  const pub = ed25519.getPublicKey(fromB64u(secretKey))
  return { publicKey: toB64u(pub), secretKey }
}

export function sign(identity: Identity, message: Uint8Array): string {
  return toB64u(ed25519.sign(message, fromB64u(identity.secretKey)))
}

export function verify(publicKey: string, message: Uint8Array, signature: string): boolean {
  if (!isB64u(publicKey, 32) || !isB64u(signature, 64)) return false
  try {
    return ed25519.verify(fromB64u(signature), message, fromB64u(publicKey))
  } catch {
    return false
  }
}

export const isPublicKey = (value: unknown): value is string => isB64u(value, 32)

/**
 * Human-comparable safety code for a public key: 12 digits in 3 groups.
 * Two people reading the same code to each other confirms the key is the
 * one they expect (the display name alone proves nothing).
 */
export async function safetyCode(publicKey: string): Promise<string> {
  const digest = await sha256(utf8('sotto/v1/safety/' + publicKey))
  let digits = ''
  for (let i = 0; digits.length < 12; i += 4) {
    const n = ((digest[i]! << 24) | (digest[i + 1]! << 16) | (digest[i + 2]! << 8) | digest[i + 3]!) >>> 0
    digits += String(n % 10000).padStart(4, '0')
  }
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)}`
}
