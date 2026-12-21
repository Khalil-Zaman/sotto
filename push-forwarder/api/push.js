// Passes one encrypted notification to a browser vendor's push service. Holds
// no keys, stores nothing and logs nothing. It exists because push services
// don't accept requests from web pages. Runs anywhere with fetch handlers.
export const config = { runtime: 'edge' }

const services = /^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/
const text = (x, max, pattern) => typeof x === 'string' && x.length <= max && pattern.test(x)

/** Only fixed push hosts over HTTPS, so this can't be used to reach anything else. */
export function allowed(endpoint, extra) {
  try {
    const url = new URL(endpoint)
    if (extra && url.origin === extra) return true
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && services.test(url.hostname)
  } catch { return false }
}

export async function forward(request, { origin, testOrigin } = {}) {
  const headers = { 'Access-Control-Allow-Origin': origin ?? 'null', 'Cache-Control': 'no-store', Vary: 'Origin' }
  const reply = (code, status) => new Response(JSON.stringify(status === undefined ? {} : { status }),
    { status: code, headers: { ...headers, 'Content-Type': 'application/json' } })
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Headers': 'Content-Type' } })
  if (request.method !== 'POST') return reply(405)
  if (!origin || request.headers.get('origin') !== origin) return reply(403)
  if (Number(request.headers.get('content-length') ?? 0) > 9000) return reply(413)
  let input
  try {
    const raw = await request.text()
    if (raw.length > 9000) return reply(413)
    input = JSON.parse(raw)
  } catch { return reply(400) }
  if (!text(input?.endpoint, 1024, /^http/) || !allowed(input.endpoint, testOrigin) ||
      !text(input.authorization, 1024, /^vapid t=[\w.-]+, k=[\w-]+$/) || !text(input.body, 5600, /^[\w-]+$/)) return reply(400)
  const body = Uint8Array.from(atob(input.body.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
  try {
    const response = await fetch(input.endpoint, {
      method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { Authorization: input.authorization, 'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream', TTL: '604800', Urgency: 'high' },
    })
    return reply(200, response.status)
  } catch { return reply(502) }
}

export default request => forward(request, { origin: process.env.ALLOWED_ORIGIN })
