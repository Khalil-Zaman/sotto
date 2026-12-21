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

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Encrypted files on every configured server, so one can be down or drop them early. */
export class Blossom {
  constructor(private origins: string[], private signal: AbortSignal) {}

  private request(origin: string, path: string, options: RequestInit = {}, stop?: AbortSignal) {
    return fetch(origin + '/' + path, {
      ...options, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
      signal: AbortSignal.any([this.signal, AbortSignal.timeout(30000), ...(stop ? [stop] : [])]),
    })
  }

  /** Resolves once one server has the file. The others finish in the background. */
  async upload(parts: SealedEvent[], until: number, track: (job: Deletion) => Promise<void>) {
    const key = randomBytes(32)
    const bytes = await pack(parts, key)
    if (bytes.length > maxBlobBytes) throw Error('Oversized file')
    const hash = hex(await sha256(bytes))
    const seed = toB64u(signingSeed())
    // Retain a deletion credential even if the tab closes before the PUT returns.
    await track({ hash, seed, until })
    await Promise.any(this.origins.map(async origin => {
      const options = {
        method: 'PUT', body: bufferSource(bytes),
        headers: { Authorization: await fileAuth(origin, hash, 'upload', seed), 'Content-Type': 'application/octet-stream' },
      }
      let response = await this.request(origin, hash, options)
      if ([404, 405, 501].includes(response.status)) response = await this.request(origin, 'upload', options)
      const result: unknown = JSON.parse(fromUtf8(await read(response, 8192)))
      if (!matchesUpload(result, hash, bytes.length)) throw Error('Invalid upload descriptor')
    }))
    return { key: toB64u(key), hash, size: bytes.length }
  }

  /** Try each server in turn, moving on after a failure or four slow seconds. */
  async download(file: NonNullable<MailPacket['file']>) {
    const found = new AbortController()
    let gate: Promise<unknown> = Promise.resolve()
    const attempts = this.origins.map(origin => {
      const attempt = gate.then(async () => {
        found.signal.throwIfAborted()
        const bytes = await read(await this.request(origin, file.hash, {}, found.signal), file.size)
        if (bytes.length !== file.size || hex(await sha256(bytes)) !== file.hash) throw Error('Invalid blob')
        return bytes
      })
      gate = gate.then(() => Promise.race([sleep(4000), attempt.catch(() => undefined)]))
      return attempt
    })
    try {
      return await unpack(await Promise.any(attempts), fromB64u(file.key))
    } catch (err) {
      throw err instanceof AggregateError ? err.errors[0] : err
    } finally {
      found.abort()
    }
  }

  async remove({ hash, seed }: Deletion) {
    const done = await Promise.allSettled(this.origins.map(async origin => {
      const response = await this.request(origin, hash, {
        method: 'DELETE', headers: { Authorization: await fileAuth(origin, hash, 'delete', seed) },
      })
      return response.ok || response.status === 404
    }))
    return done.every(d => d.status === 'fulfilled' && d.value)
  }
}
