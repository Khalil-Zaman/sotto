import { describe, expect, it } from 'vitest'
import { fromB64u, toB64u, canonicalJson } from './encoding'
import { generateIdentity, identityFromSecret, safetyCode, sign, verify } from './identity'
import { deriveRoomKeys, newRoomSecret, roomIdFromSecret } from './room'
import { openEvent, sealEvent, signHello, verifyHello } from './seal'
import type { InnerEvent, SealedEvent } from '../protocol/schema'

async function sample(text = 'hello') {
  const secret = newRoomSecret()
  const keys = await deriveRoomKeys(secret)
  const alice = generateIdentity()
  const inner: InnerEvent = {
    v: 1,
    type: 'chat',
    room: keys.roomId,
    from: alice.publicKey,
    seq: 1,
    lamport: 1,
    ts: 1_700_000_000_000,
    body: { text },
  }
  const sealed = await sealEvent(inner, alice, keys.encKey)
  return { secret, keys, alice, inner, sealed }
}

const flipChar = (s: string, i: number) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1)

describe('encoding', () => {
  it('round-trips base64url', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
    expect(fromB64u(toB64u(bytes))).toEqual(bytes)
    expect(toB64u(bytes)).not.toMatch(/[+/=]/)
  })
  it('canonical JSON sorts keys and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 3 }] })).toBe('{"a":[2,{"c":3}],"b":1}')
  })
})

describe('identity', () => {
  it('signs and verifies', () => {
    const id = generateIdentity()
    const msg = new TextEncoder().encode('x')
    const sig = sign(id, msg)
    expect(verify(id.publicKey, msg, sig)).toBe(true)
    expect(verify(generateIdentity().publicKey, msg, sig)).toBe(false)
    expect(verify(id.publicKey, new TextEncoder().encode('y'), sig)).toBe(false)
  })
  it('restores from an exported secret', () => {
    const id = generateIdentity()
    expect(identityFromSecret(id.secretKey)).toEqual(id)
  })
  it('produces a stable 12-digit safety code', async () => {
    const id = generateIdentity()
    const code = await safetyCode(id.publicKey)
    expect(code).toMatch(/^\d{4} \d{4} \d{4}$/)
    expect(await safetyCode(id.publicKey)).toBe(code)
  })
})

describe('room keys', () => {
  it('derives a stable room id and independent keys', async () => {
    const secret = newRoomSecret()
    const a = await deriveRoomKeys(secret)
    const b = await deriveRoomKeys(secret)
    expect(a.roomId).toBe(b.roomId)
    expect(a.roomId).toBe(await roomIdFromSecret(secret))
    expect(a.signalPassword).toBe(b.signalPassword)
    expect(a.signalPassword).not.toContain(secret)
    expect((await deriveRoomKeys(newRoomSecret())).roomId).not.toBe(a.roomId)
  })
  it('rejects malformed secrets', async () => {
    await expect(deriveRoomKeys('short')).rejects.toThrow()
  })
})

describe('seal / open', () => {
  it('round-trips an event', async () => {
    const { keys, sealed, inner } = await sample('hi there')
    const res = await openEvent(sealed, keys.encKey, keys.roomId)
    expect(res.ok && res.inner).toEqual(inner)
  })

  it('hides sender, type and text from the envelope', async () => {
    const { sealed, alice } = await sample('top secret words')
    const json = JSON.stringify(sealed)
    expect(json).not.toContain('top secret')
    expect(json).not.toContain(alice.publicKey)
    expect(json).not.toContain('chat')
    expect(Object.keys(sealed).sort()).toEqual(['c', 'id', 'n', 'r', 'v'])
  })

  it('fails with the wrong room key', async () => {
    const { sealed, keys } = await sample()
    const other = await deriveRoomKeys(newRoomSecret())
    expect(await openEvent(sealed, other.encKey, keys.roomId)).toEqual({ ok: false, error: 'decrypt-failed' })
  })

  it('rejects tampered ciphertext (id check)', async () => {
    const { sealed, keys } = await sample()
    const tampered: SealedEvent = { ...sealed, c: flipChar(sealed.c, 10) }
    expect(await openEvent(tampered, keys.encKey, keys.roomId)).toEqual({ ok: false, error: 'bad-id' })
  })

  it('rejects tampered ciphertext even with a recomputed id (AEAD check)', async () => {
    const { sealed, keys } = await sample()
    const { eventIdFor } = await import('./seal')
    const c = flipChar(sealed.c, 10)
    const id = await eventIdFor(fromB64u(sealed.n), fromB64u(c))
    expect(await openEvent({ ...sealed, c, id }, keys.encKey, keys.roomId)).toEqual({
      ok: false,
      error: 'decrypt-failed',
    })
  })

  it('rejects an envelope moved to another room', async () => {
    const { sealed, keys } = await sample()
    const other = await deriveRoomKeys(newRoomSecret())
    expect(await openEvent({ ...sealed, r: other.roomId }, keys.encKey, other.roomId)).toEqual({
      ok: false,
      error: 'decrypt-failed',
    })
    expect(await openEvent(sealed, keys.encKey, other.roomId)).toEqual({ ok: false, error: 'room-mismatch' })
  })

  it('rejects a member forging another member as sender', async () => {
    // Mallory has the room key, so she can encrypt, but she cannot sign as Alice.
    const { keys, alice } = await sample()
    const mallory = generateIdentity()
    const forged: InnerEvent = {
      v: 1,
      type: 'chat',
      room: keys.roomId,
      from: mallory.publicKey,
      seq: 1,
      lamport: 1,
      ts: 1,
      body: { text: 'I am Alice' },
    }
    const sealed = await sealEvent(forged, mallory, keys.encKey)
    // re-encrypt the same signed payload with from swapped to Alice
    const { bufferSource, utf8, randomBytes } = await import('./encoding')
    const { eventIdFor } = await import('./seal')
    const opened = await openEvent(sealed, keys.encKey, keys.roomId)
    if (!opened.ok) throw new Error('setup failed')
    const swapped = { e: { ...opened.inner, from: alice.publicKey }, sig: opened.sig }
    const nonce = randomBytes(12)
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: bufferSource(nonce), additionalData: bufferSource(utf8(`sotto/v1/event/${keys.roomId}`)) },
        keys.encKey,
        bufferSource(utf8(canonicalJson(swapped)))
      )
    )
    const evil: SealedEvent = { v: 1, id: await eventIdFor(nonce, ct), r: keys.roomId, n: toB64u(nonce), c: toB64u(ct) }
    expect(await openEvent(evil, keys.encKey, keys.roomId)).toEqual({ ok: false, error: 'bad-signature' })
  })

  it('refuses to seal for someone else or an invalid event', async () => {
    const { keys, inner } = await sample()
    await expect(sealEvent(inner, generateIdentity(), keys.encKey)).rejects.toThrow()
    const alice = generateIdentity()
    await expect(
      sealEvent({ ...inner, from: alice.publicKey, body: { text: '' } }, alice, keys.encKey)
    ).rejects.toThrow()
  })
})

describe('hello', () => {
  it('binds identity to the transport peer id', () => {
    const id = generateIdentity()
    const sig = signHello(id, 'room', 'peerA', 5)
    expect(verifyHello(id.publicKey, 'room', 'peerA', 5, sig)).toBe(true)
    expect(verifyHello(id.publicKey, 'room', 'peerB', 5, sig)).toBe(false)
    expect(verifyHello(id.publicKey, 'other', 'peerA', 5, sig)).toBe(false)
  })
})
