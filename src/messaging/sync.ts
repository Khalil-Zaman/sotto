/**
 * Store-and-forward reconciliation.
 *
 * Every event has coordinates (sender, seq). A peer summarises what it holds
 * per sender as a contiguous high-water mark plus a short list of extra seqs
 * held above it (gaps happen when events arrive out of order). The other side
 * replies with every live event the summary doesn't cover.
 *
 * Tombstones (expired or pruned events) count as held, so an event deleted on
 * one device can't be re-imported from another, and the cursor still advances.
 * This is a pull protocol: replies are only ever sent in answer to a summary,
 * so there are no forwarding loops by construction.
 */
import { LIMITS, type SenderCursor, type Summary } from '../protocol/schema'
import type { StoredEvent } from '../storage/types'

export function buildSummary(events: Iterable<Pick<StoredEvent, 'from' | 'seq'>>): Summary {
  const bySender = new Map<string, number[]>()
  for (const e of events) {
    const list = bySender.get(e.from)
    if (list) list.push(e.seq)
    else bySender.set(e.from, [e.seq])
  }
  const summary: Summary = {}
  let senders = 0
  for (const [from, seqs] of bySender) {
    if (senders++ >= LIMITS.summarySenders) break
    seqs.sort((a, b) => a - b)
    let c = 0
    let i = 0
    while (i < seqs.length && seqs[i]! <= c + 1) {
      c = Math.max(c, seqs[i]!)
      i++
    }
    const extras = [...new Set(seqs.slice(i))].slice(0, LIMITS.summaryExtras)
    const cursor: SenderCursor = { c }
    if (extras.length) cursor.x = extras
    summary[from] = cursor
  }
  return summary
}

export function summaryCovers(summary: Summary, from: string, seq: number): boolean {
  const cur = summary[from]
  if (!cur) return false
  return seq <= cur.c || (cur.x?.includes(seq) ?? false)
}

/** Live events the summarised peer is missing, oldest first (by Lamport clock). */
export function missingFrom(summary: Summary, events: StoredEvent[], max = 2000, peerHas?: ReadonlySet<string>): StoredEvent[] {
  // Connection-local acknowledgements cover gaps omitted from bounded summaries.
  return events
    .filter((e) => !e.gone && e.sealed && !peerHas?.has(e.id) && !summaryCovers(summary, e.from, e.seq))
    .sort((a, b) => a.lamport - b.lamport || a.seq - b.seq)
    .slice(0, max)
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
