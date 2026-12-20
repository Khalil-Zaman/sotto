import { bufferSource, fromB64u, fromUtf8, randomBytes, sha256, toB64u } from '../crypto/encoding'
import { fileAuth, hex, pack, signingSeed, unpack } from '../crypto/mail'
import { matchesUpload, maxBlobBytes, type MailPacket, type SealedEvent } from '../protocol/schema'
import type { Deletion } from '../storage/types'

async function read(response: Response, limit: number) {
  if (!response.ok || !response.body) throw Error('Blob unavailable')
  const reader = response.body.getReader()
  const bytes = new Uint8Array(limit)
  let offset = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return bytes.subarray(0, offset)
      if (offset + value.length > limit) throw Error('Oversized response')
      bytes.set(value, offset)
      offset += value.length
    }
  } finally {
    await reader.cancel()
  }
}

export class Blossom {
  constructor(private origin: string, private signal: AbortSignal) {}

  private request(path: string, options: RequestInit = {}) {
    return fetch(this.origin + '/' + path, {
      ...options, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
      signal: AbortSignal.any([this.signal, AbortSignal.timeout(30000)]),
    })
  }

  async upload(parts: SealedEvent[], until: number, track: (job: Deletion) => Promise<void>) {
    const key = randomBytes(32)
    const bytes = await pack(parts, key)
    if (bytes.length > maxBlobBytes) throw Error('Oversized file')
    const hash = hex(await sha256(bytes))
    const seed = toB64u(signingSeed())
    // Retain a deletion credential even if the tab closes before the PUT returns.
    await track({ hash, seed, until })
    const options = {
      method: 'PUT', body: bufferSource(bytes),
      headers: { Authorization: await fileAuth(this.origin, hash, 'upload', seed), 'Content-Type': 'application/octet-stream' },
    }
    let response = await this.request(hash, options)
    if ([404, 405, 501].includes(response.status)) response = await this.request('upload', options)
    const result: unknown = JSON.parse(fromUtf8(await read(response, 8192)))
    if (!matchesUpload(result, hash, bytes.length)) throw Error('Invalid upload descriptor')
    return { key: toB64u(key), hash, size: bytes.length }
  }

  async download(file: NonNullable<MailPacket['file']>) {
    const bytes = await read(await this.request(file.hash), file.size)
    if (bytes.length !== file.size || hex(await sha256(bytes)) !== file.hash) throw Error('Invalid blob')
    return unpack(bytes, fromB64u(file.key))
  }

  async remove({ hash, seed }: Deletion) {
    const response = await this.request(hash, {
      method: 'DELETE', headers: { Authorization: await fileAuth(this.origin, hash, 'delete', seed) },
    })
    return response.ok || response.status === 404
  }
}
