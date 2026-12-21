import { bufferSource, concatBytes, fromB64u, fromUtf8, isB64u, randomBytes, toB64u, utf8 } from './encoding'

// The only thing copied to the clipboard is the destination's public key.
// Its non-exportable private half stays in IndexedDB until a successful import.
export interface Receiver {
  code: string
  privateKey: CryptoKey
}

const params = { name: 'ECDH', namedCurve: 'P-256' }
const prefix = 'sotto-move-1.'
const context = bufferSource(utf8('sotto/device-transfer/v1'))
export const maxTransfer = 64 * 1024 * 1024

async function keyPair() {
  const pair = await crypto.subtle.generateKey(params, false, ['deriveBits'])
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { pub, privateKey: pair.privateKey }
}

export async function newReceiver(): Promise<Receiver> {
  const { pub, privateKey } = await keyPair()
  return { code: prefix + toB64u(pub), privateKey }
}

export function receiverKey(code: string) {
  if (!code.startsWith(prefix) || !isB64u(code.slice(prefix.length), 65)) throw Error('Copy the full pairing code from the empty app.')
  return crypto.subtle.importKey('raw', bufferSource(fromB64u(code.slice(prefix.length))), params, false, [])
}

async function fileKey(privateKey: CryptoKey, peer: CryptoKey, salt: Uint8Array) {
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256)
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bufferSource(salt), info: context },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function encryptTransfer(code: string, data: unknown) {
  const bytes = utf8(JSON.stringify(data))
  if (bytes.length + 93 > maxTransfer) throw Error('This transfer exceeds 64 MiB. Cancel the move to keep using this browser.')
  const { pub, privateKey } = await keyPair()
  const nonce = randomBytes(12)
  const key = await fileKey(privateKey, await receiverKey(code), nonce)
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bufferSource(nonce), additionalData: context },
    key, bufferSource(bytes))
  return new Blob([bufferSource(concatBytes(pub, nonce, new Uint8Array(encrypted)))], { type: 'application/octet-stream' })
}

export async function decryptTransfer(receiver: Receiver, file: Blob): Promise<unknown> {
  if (file.size <= 93 || file.size > maxTransfer) throw Error('Choose a Sotto transfer file up to 64 MiB.')
  try {
    const data = await file.arrayBuffer()
    const peer = await crypto.subtle.importKey('raw', data.slice(0, 65), params, false, [])
    const nonce = new Uint8Array(data, 65, 12)
    const key = await fileKey(receiver.privateKey, peer, nonce)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: context },
      key, new Uint8Array(data, 77))
    return JSON.parse(fromUtf8(new Uint8Array(plain)))
  } catch {
    throw Error('This file is damaged or was made for a different installation.')
  }
}
