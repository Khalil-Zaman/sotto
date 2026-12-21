// Loopback-only: the real forwarder in front of a pretend push service that
// keeps what it receives, for local development and browser tests.
import { createServer } from 'node:http'
import { forward } from '../push-forwarder/api/push.js'

const read = async req => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

export async function startPush({ origin, port = 0 }) {
  const received = []
  const server = createServer(async (req, res) => {
    const url = 'http://127.0.0.1:' + server.address().port
    if (req.url === '/received') return res.end(JSON.stringify(received))
    if (req.url.startsWith('/send/')) {
      received.push({ to: req.url.slice(6), headers: req.headers, body: (await read(req)).toString('base64url') })
      return res.writeHead(201).end()
    }
    const body = await read(req)
    const reply = await forward(new Request(url + req.url, { method: req.method, headers: req.headers,
      ...(body.length ? { body } : {}) }), { origin, testOrigin: url })
    res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(Buffer.from(await reply.arrayBuffer()))
  })
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  return 'http://127.0.0.1:' + server.address().port
}
