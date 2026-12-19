/**
 * In-memory transport for deterministic tests. A MemoryHub stands in for the
 * relays and the WebRTC mesh: nodes in the same room that are both online are
 * connected. Delivery is asynchronous and can be shuffled to simulate
 * out-of-order arrival. Frames are JSON round-tripped, as on the wire.
 */
import type { JoinOptions, RoomTransport, TransportFactory, TransportIssue } from './transport'

type Handler<A extends unknown[]> = (...args: A) => void

class MemoryTransport implements RoomTransport {
  frameHandlers: Handler<[unknown, string]>[] = []
  joinHandlers: Handler<[string]>[] = []
  leaveHandlers: Handler<[string]>[] = []
  issueHandlers: Handler<[TransportIssue]>[] = []
  connected = new Set<string>()
  left = false

  constructor(
    private hub: MemoryHub,
    readonly selfId: string,
    readonly roomId: string,
    readonly password: string
  ) {}

  send(frame: unknown, to?: string[]) {
    if (this.left) return
    const targets = to ?? [...this.connected]
    for (const peer of targets) if (this.connected.has(peer)) this.hub.deliver(this, peer, JSON.stringify(frame))
  }
  onFrame(h: Handler<[unknown, string]>) {
    this.frameHandlers.push(h)
  }
  onPeerJoin(h: Handler<[string]>) {
    this.joinHandlers.push(h)
  }
  onPeerLeave(h: Handler<[string]>) {
    this.leaveHandlers.push(h)
  }
  onIssue(h: Handler<[TransportIssue]>) {
    this.issueHandlers.push(h)
  }
  peers() {
    return [...this.connected]
  }
  async leave() {
    this.hub.detach(this)
  }
}

export interface HubOptions {
  /** Shuffle each delivery batch to simulate out-of-order arrival. */
  shuffle?: boolean
  /** Deterministic random source for shuffling. */
  random?: () => number
}

export class MemoryHub {
  private transports = new Set<MemoryTransport>()
  private queue: Array<() => void> = []
  private scheduled = false
  private nextId = 1
  /** Count of frames delivered, by frame type. Lets tests check for forwarding loops. */
  readonly delivered: Record<string, number> = {}
  /** Pairs of transport ids that cannot reach each other (simulated NAT failure). */
  private blocked = new Set<string>()

  constructor(private options: HubOptions = {}) {}

  /** A TransportFactory for one simulated device. */
  factory(): TransportFactory {
    return { join: async (opts: JoinOptions) => this.attach(opts) }
  }

  block(a: string, b: string) {
    this.blocked.add([a, b].sort().join('|'))
  }

  private attach(opts: JoinOptions): RoomTransport {
    const t = new MemoryTransport(this, `peer${this.nextId++}`, opts.roomId, opts.password)
    for (const other of this.transports) {
      if (other.roomId !== t.roomId || other.password !== t.password) continue
      if (this.blocked.has([t.selfId, other.selfId].sort().join('|'))) continue
      t.connected.add(other.selfId)
      other.connected.add(t.selfId)
      this.enqueue(() => {
        if (!t.left && !other.left) {
          other.joinHandlers.forEach((h) => h(t.selfId))
          t.joinHandlers.forEach((h) => h(other.selfId))
        }
      })
    }
    this.transports.add(t)
    return t
  }

  detach(t: MemoryTransport) {
    if (t.left) return
    t.left = true
    this.transports.delete(t)
    for (const other of this.transports) {
      if (other.connected.delete(t.selfId)) {
        this.enqueue(() => other.leaveHandlers.forEach((h) => h(t.selfId)))
      }
    }
    t.connected.clear()
  }

  deliver(from: MemoryTransport, toId: string, json: string) {
    const to = [...this.transports].find((x) => x.selfId === toId)
    if (!to) return
    this.enqueue(() => {
      if (to.left || from.left || !to.connected.has(from.selfId)) return
      const frame = JSON.parse(json) as { t?: string }
      const type = String(frame.t)
      this.delivered[type] = (this.delivered[type] ?? 0) + 1
      to.frameHandlers.forEach((h) => h(frame, from.selfId))
    })
  }

  private enqueue(fn: () => void) {
    this.queue.push(fn)
    if (!this.scheduled) {
      this.scheduled = true
      setTimeout(() => this.flush(), 0)
    }
  }

  private flush() {
    this.scheduled = false
    const batch = this.queue.splice(0)
    if (this.options.shuffle) {
      const rand = this.options.random ?? Math.random
      for (let i = batch.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1))
        ;[batch[i], batch[j]] = [batch[j]!, batch[i]!]
      }
    }
    for (const fn of batch) fn()
  }
}
