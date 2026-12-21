export function providerOrigin(value: string | undefined, protocol: 'https:' | 'wss:') {
  if (!value) return undefined
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.origin !== value || (url.protocol !== protocol && !(local && url.protocol === protocol.replace('s:', ':'))))
    throw Error('Expected a secure provider origin without a path or trailing slash')
  return url.origin
}

function originList(value: string | undefined, protocol: 'https:' | 'wss:', max: number, what: string) {
  const list = [...new Set((value ?? '').split(',').map(s => s.trim()).filter(Boolean))]
  if (list.length > max) throw Error(`Expected at most ${what}`)
  return list.map(s => providerOrigin(s, protocol)!)
}

/** Comma-separated mailbox relays. Packets go to all of them and are read from all of them. */
export const relayOrigins = (value: string | undefined) => originList(value, 'wss:', 5, 'five mailbox relays')
/** Comma-separated media servers. Files go to all of them and are read from the first that answers. */
export const mediaOrigins = (value: string | undefined) => originList(value, 'https:', 3, 'three media servers')
