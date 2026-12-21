#!/usr/bin/env node
/**
 * Minimal in-memory Nostr relay (NIP-01 subset) for local development, CI and
 * end-to-end tests, so nothing depends on public relays being up.
 *
 * Supports EVENT, REQ (ids, authors, kinds, since, until, limit, #<tag>),
 * CLOSE, EOSE, OK. Ephemeral kinds (20000-29999) are broadcast and never
 * stored, which is what Trystero uses. It does NOT verify event signatures:
 * never expose it to the internet.
 *
 *   node tools/dev-relay.mjs [--port 7777] [--host 127.0.0.1]
 */
import { WebSocketServer } from 'ws'

export function startRelay({ port = 7777, host = '127.0.0.1', log = false, maxLimit = 500 } = {}) {
  const stored = []
  const subs = new Map() // ws -> Map<subId, filters[]>

  const matches = (filter, ev) => {
    if (filter.ids && !filter.ids.some((p) => ev.id.startsWith(p))) return false
    if (filter.authors && !filter.authors.some((p) => ev.pubkey.startsWith(p))) return false
    if (filter.kinds && !filter.kinds.includes(ev.kind)) return false
    if (filter.since && ev.created_at < filter.since) return false
    if (filter.until && ev.created_at > filter.until) return false
    for (const [key, values] of Object.entries(filter)) {
      if (!key.startsWith('#') || !Array.isArray(values)) continue
      const tag = key.slice(1)
      if (!ev.tags?.some((t) => t[0] === tag && values.includes(t[1]))) return false
    }
    return true
  }

  const wss = new WebSocketServer({ port, host, maxPayload: 512 * 1024 })
  wss.on('connection', (ws) => {
    subs.set(ws, new Map())
    ws.on('close', () => subs.delete(ws))
    ws.on('message', (raw) => {
      let msg
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return ws.send(JSON.stringify(['NOTICE', 'invalid: bad json']))
      }
      if (!Array.isArray(msg)) return
      const [type, ...rest] = msg
      if (type === 'EVENT') {
        const ev = rest[0]
        if (!ev || typeof ev.id !== 'string' || typeof ev.kind !== 'number') {
          return ws.send(JSON.stringify(['OK', ev?.id ?? '', false, 'invalid: malformed event']))
        }
        const ephemeral = ev.kind >= 20000 && ev.kind < 30000
        if (!ephemeral) {
          stored.push(ev)
          if (stored.length > 10_000) stored.shift()
        }
        ws.send(JSON.stringify(['OK', ev.id, true, '']))
        for (const [client, clientSubs] of subs) {
          for (const [subId, filters] of clientSubs) {
            if (filters.some((f) => matches(f, ev))) client.send(JSON.stringify(['EVENT', subId, ev]))
          }
        }
        if (log) console.log(`[relay] event kind=${ev.kind} ephemeral=${ephemeral}`)
      } else if (type === 'REQ') {
        const [subId, ...filters] = rest
        subs.get(ws)?.set(subId, filters)
        // Like real relays: newest first, never more than the relay's own cap per filter.
        const reply = new Set(filters.flatMap((f) => stored.filter((ev) => matches(f, ev))
          .sort((a, b) => b.created_at - a.created_at).slice(0, Math.min(f.limit ?? maxLimit, maxLimit))))
        for (const ev of reply) ws.send(JSON.stringify(['EVENT', subId, ev]))
        ws.send(JSON.stringify(['EOSE', subId]))
      } else if (type === 'CLOSE') {
        subs.get(ws)?.delete(rest[0])
      }
    })
  })
  return new Promise((resolve) => {
    wss.on('listening', () => resolve({ url: `ws://${host}:${wss.address().port}`, stored, close: () => new Promise((r) => wss.close(r)) }))
  })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name)
    return i > -1 ? process.argv[i + 1] : fallback
  }
  const port = Number(arg('--port', process.env.RELAY_PORT ?? 7777))
  const host = arg('--host', '127.0.0.1')
  startRelay({ port, host, log: process.argv.includes('--verbose') }).then(({ url }) => {
    console.log(`Sotto dev relay listening on ${url} (local testing only)`)
  })
}
