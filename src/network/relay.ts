import { relayResponse, type RelayEvent } from '../protocol/schema'

// One short NIP-01 session per poll. Subscribe before sending so a reconnect
// always recovers recent packets, including ones missed while suspended.
export const mailKind = 4578
export function exchange(url: string, tag: string, outgoing: RelayEvent[], signal: AbortSignal, since: number) {
  return new Promise<{ incoming: RelayEvent[]; accepted: Set<string>; complete: boolean }>((resolve, reject) => {
    signal.throwIfAborted()
    const ws = new WebSocket(url)
    const incoming: RelayEvent[] = []
    const pending = new Set(outgoing.map(e => e.id))
    const accepted = new Set<string>()
    let ended = false
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null
      ws.close()
      if (ended || accepted.size) resolve({ incoming, accepted, complete: ended })
      else reject(Error('Relay unavailable'))
    }
    const timer = setTimeout(finish, 12000)
    signal.addEventListener('abort', finish)
    ws.onclose = ws.onerror = finish
    ws.onopen = () => {
      ws.send(JSON.stringify(['REQ', 'mail', { kinds: [mailKind], '#t': [tag], since, limit: 500 }]))
      for (const event of outgoing) ws.send(JSON.stringify(['EVENT', event]))
    }
    ws.onmessage = ({ data }) => {
      const msg = relayResponse(data)
      if (msg?.type === 'end') ended = true
      if (msg?.type === 'ok' && pending.delete(msg.id) && msg.accepted) accepted.add(msg.id)
      if (msg?.type === 'event' && incoming.length < 500) incoming.push(msg.event)
      if (ended && !pending.size) finish()
    }
  })
}
