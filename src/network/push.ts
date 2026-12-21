import { toB64u } from '../crypto/encoding'

/**
 * Hand one encrypted notification to the forwarder. Browsers can't post to push
 * services themselves because those don't allow cross-origin requests. Resolves
 * to the push service's status: 404 or 410 means the subscription is gone.
 */
export async function forwardPush(origin: string, endpoint: string, authorization: string, body: Uint8Array) {
  const response = await fetch(origin + '/', {
    method: 'POST',
    // A plain type avoids a preflight, and keepalive lets it finish while the app closes.
    headers: { 'Content-Type': 'text/plain' }, keepalive: true,
    body: JSON.stringify({ endpoint, authorization, body: toB64u(body) }),
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw Error('Forwarder unavailable')
  const { status } = await response.json() as { status?: unknown }
  if (typeof status !== 'number') throw Error('Forwarder unavailable')
  return status
}
