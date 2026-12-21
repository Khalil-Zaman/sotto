import { relayResponse, type RelayEvent } from '../protocol/schema'

// One short NIP-01 session per poll. Subscribe before sending so a reconnect
// always recovers recent packets, including ones missed while suspended.
export const mailKind = 4578
/** Bounds what a flood under our public tag can make one session download. */
const maxIncoming = 5000
const stall = 12_000
/** A dead relay must not hold up a message someone just typed. */
const connect = 5_000

/**
 * Send packets and read everything stored since a time. Relays cap a reply at
 * their own limit (often 100 to 500), newest first, so keep asking for older
 * pages until one adds nothing. `complete` means every page was read.
 */
export function exchange(url: string, tag: string, outgoing: RelayEvent[], signal: AbortSignal, since: number) {
  return new Promise<{ incoming: RelayEvent[]; accepted: Set<string>; complete: boolean }>((resolve, reject) => {
    signal.throwIfAborted()
    const ws = new WebSocket(url)
    const incoming = new Map<string, RelayEvent>()
    const pending = new Set(outgoing.map(e => e.id))
    const accepted = new Set<string>()
    let ended = false
    let held = 0
    let oldest = Infinity
    let timer: ReturnType<typeof setTimeout>
    const finish = () => {
      clearTimeout(timer)
      clearTimeout(limit)
      signal.removeEventListener('abort', finish)
      ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null
      ws.close()
      if (ended || accepted.size || incoming.size) resolve({ incoming: [...incoming.values()], accepted, complete: ended })
      else reject(Error('Relay unavailable'))
    }
    const wait = (ms = stall) => { clearTimeout(timer); timer = setTimeout(finish, ms) }
    const limit = setTimeout(finish, stall * 5)
    wait(connect)
    signal.addEventListener('abort', finish)
    ws.onclose = ws.onerror = finish
    // `until` is inclusive: several packets can share the oldest second.
    const page = () => ws.send(JSON.stringify(['REQ', 'mail',
      { kinds: [mailKind], '#t': [tag], since, limit: 500, ...(incoming.size ? { until: oldest } : {}) }]))
    ws.onopen = () => {
      wait()
      page()
      for (const event of outgoing) ws.send(JSON.stringify(['EVENT', event]))
    }
    ws.onmessage = ({ data }) => {
      const msg = relayResponse(data)
      if (msg?.type === 'closed') return finish()
      if (msg?.type === 'ok' && pending.delete(msg.id) && msg.accepted) accepted.add(msg.id)
      if (msg?.type === 'event' && incoming.size < maxIncoming) {
        incoming.set(msg.event.id, msg.event)
        oldest = Math.min(oldest, msg.event.created_at)
      }
      if (msg?.type === 'end' && !ended) {
        wait()
        if (incoming.size === held || incoming.size >= maxIncoming) ended = true
        else { held = incoming.size; page() }
      }
      if (ended && !pending.size) finish()
    }
  })
}
