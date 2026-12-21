export function providerOrigin(value: string | undefined, protocol: 'https:' | 'wss:') {
  if (!value) return undefined
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.origin !== value || (url.protocol !== protocol && !(local && url.protocol === protocol.replace('s:', ':'))))
    throw Error('Expected a secure provider origin without a path or trailing slash')
  return url.origin
}

/** Comma-separated mailbox relays. Packets go to all of them and are read from all of them. */
export function relayOrigins(value: string | undefined) {
  const list = [...new Set((value ?? '').split(',').map(s => s.trim()).filter(Boolean))]
  if (list.length > 5) throw Error('Expected at most five mailbox relays')
  return list.map(s => providerOrigin(s, 'wss:')!)
}
