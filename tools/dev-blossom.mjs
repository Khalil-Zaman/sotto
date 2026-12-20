// Loopback-only, volatile fixture for local development and browser tests.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { schnorr } from '@noble/curves/secp256k1.js'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
function authorize(req, id) {
  const e = JSON.parse(Buffer.from(req.headers.authorization.split(' ')[1], 'base64url'))
  const tag = key => e.tags.find(([name]) => name === key)?.[1]
  if (e.kind !== 24242 || tag('x') !== id || tag('server') !== '127.0.0.1' ||
      tag('t') !== (req.method === 'DELETE' ? 'delete' : 'upload') || +tag('expiration') <= Date.now()/1000 ||
      e.id !== hash(JSON.stringify([0,e.pubkey,e.created_at,e.kind,e.tags,e.content])) ||
      !schnorr.verify(Buffer.from(e.sig,'hex'), Buffer.from(e.id,'hex'), Buffer.from(e.pubkey,'hex'))) throw Error()
  return e.pubkey
}

export async function startBlossom() {
  const files = new Map()
  const server = createServer(async (req,res) => {
    res.setHeader('Access-Control-Allow-Origin','*')
    res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type')
    res.setHeader('Access-Control-Allow-Methods','GET, PUT, DELETE, OPTIONS')
    const fail = code => res.writeHead(code).end()
    if (req.method === 'OPTIONS') return fail(204)
    const id = req.url.slice(1)
    if (!/^[0-9a-f]{64}$/.test(id)) return fail(404)
    try {
      if (req.method === 'GET') return files.has(id) ? res.end(files.get(id).bytes) : fail(404)
      const owner = authorize(req,id)
      if (req.method === 'DELETE') {
        if (files.get(id)?.owner !== owner) return fail(403)
        files.delete(id)
        return fail(204)
      }
      if (req.method !== 'PUT' || +req.headers['content-length'] > 2400000 ||
          req.headers['content-type'] !== 'application/octet-stream') return fail(400)
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 2400000) return fail(413)
        chunks.push(chunk)
      }
      const bytes = Buffer.concat(chunks)
      if (hash(bytes) !== id) return fail(400)
      files.set(id,{ bytes, owner })
      if (files.size > 64) files.delete(files.keys().next().value)
      res.end(JSON.stringify({ sha256:id, size, url:'https://invalid.example/ignored' }))
    } catch { fail(403) }
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  return 'http://127.0.0.1:' + server.address().port
}
