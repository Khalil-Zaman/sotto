/**
 * Transport boundary. The messaging core only sees this interface, so the
 * signalling strategy (Trystero/Nostr today; a self-hosted relay, TURN or a
 * community mailbox later) can change without touching messaging or crypto.
 *
 * Frames are plain JSON values. Delivery is best effort and unordered: the
 * messaging layer handles loss, duplication and reordering itself.
 */
export interface RoomTransport {
  /** This session's transport-level peer id. */
  readonly selfId: string
  /** Send to specific peers, or to every connected peer when `to` is omitted. */
  send(frame: unknown, to?: string[]): void
  onFrame(handler: (frame: unknown, fromPeer: string) => void): void
  onPeerJoin(handler: (peerId: string) => void): void
  onPeerLeave(handler: (peerId: string) => void): void
  /** Non-fatal problems worth surfacing (e.g. relay or connection failures). */
  onIssue(handler: (issue: TransportIssue) => void): void
  peers(): string[]
  leave(): Promise<void>
}

export interface TransportIssue {
  code: 'relay-failed' | 'peer-connect-failed' | 'other'
  message: string
}

export interface JoinOptions {
  roomId: string
  /** Signalling password, derived from the room secret. Never the message key. */
  password: string
}

export interface TransportFactory {
  join(options: JoinOptions): Promise<RoomTransport>
}
