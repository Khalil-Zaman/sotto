export function providerOrigin(value: string | undefined, protocol: 'https:' | 'wss:') {
  if (!value) return undefined
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.origin !== value || (url.protocol !== protocol && !(local && url.protocol === protocol.replace('s:', ':'))))
    throw Error('Expected a secure provider origin without a path or trailing slash')
  return url.origin
}
