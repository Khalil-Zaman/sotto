# Architecture

## Modules

```
src/
  crypto/      identity (Ed25519), room key derivation (HKDF), seal/open, hello proofs
  protocol/    wire + storage schema, limits, strict validators for everything inbound
  storage/     Store interface; IndexedDB (idb) and in-memory implementations
  network/     RoomTransport interface; Trystero/Nostr implementation; in-memory hub for tests
  messaging/   RoomEngine (send/receive/sync/receipts/presence), sync algorithm, view projection
  app/         AppController (one engine per chat), invite links, generated names
  ui/          React screens and components (no protocol logic)
  pwa/         service worker registration and update prompt
tools/         local Nostr relay, one-command offline dev, icon renderer
e2e/           Playwright tests, test server, group-size benchmark
```

Dependency direction: `ui → app → messaging → (crypto, protocol, storage, network)`. `messaging`
never imports Trystero or React. It only sees `Store` and `RoomTransport`, which is why the whole
protocol can be tested deterministically in Node with in-memory fakes.

## Keys

Each **device** has one Ed25519 keypair (via `@noble/curves`, so it behaves the same on every browser).
The public key is the sender ID. The secret key never leaves the device except through an explicit
backup the user downloads.

Each **room** is one random 32-byte secret. Everything else derives from it:

| Derived value | How | Who sees it |
| --- | --- | --- |
| room ID | `SHA-256("sotto/v1/room-id" ‖ secret)[0..16]` | peers, relays (hashed again by Trystero) |
| message key | `HKDF-SHA256(secret, info="sotto/v1/enc")` → AES-256-GCM | members only |
| signalling password | `HKDF-SHA256(secret, info="sotto/v1/signal")` | given to Trystero |

The signalling password and the message key are independent: knowing one doesn't give the other.

## Invite links

`https://host/path/#join=<secret>&n=<inviter name>&t=<title>`. The fragment is never sent in HTTP
requests or Referer headers. The app reads it once, stores the room, then `history.replaceState`s it
away. `n` and `t` are display hints only, shown until real data syncs.

## Message envelope (protocol v1)

Two layers. What peers store and forward (`SealedEvent`):

```json
{ "v": 1, "id": "<22 chars>", "r": "<room id>", "n": "<12-byte nonce>", "c": "<ciphertext>" }
```

- `id = base64url(SHA-256(nonce ‖ ciphertext)[0..16])`. Any peer can check and de-duplicate it without
  the key, and nobody can change the content without changing the id.
- `c = AES-256-GCM(messageKey, nonce, aad="sotto/v1/event/<room id>", canonicalJSON(SignedInner))`

Inside the ciphertext (`SignedInner`):

```json
{
  "e": { "v": 1, "type": "chat", "room": "...", "from": "<Ed25519 pub>", "seq": 7, "lamport": 42,
         "ts": 1734600000000, "exp": 1734686400000, "body": { "text": "hi", "replyTo": "<id>" } },
  "sig": "<Ed25519 over 'sotto/v1/sig\\n' + canonicalJSON(e)>"
}
```

Sender, type, timestamps, sequence numbers and content are all encrypted. A relay or eavesdropper on
the data channel (which is also DTLS-encrypted) learns only the room ID, sizes and timing.

**Types:** `chat`, `reaction` (target, emoji, on/off), `receipt` (delivered ids, read ids), `profile`
(name, emoji, colour), `room` (title). New structured types can be added to `protocol/schema.ts`
without touching transport or crypto. Unknown types are currently rejected rather than stored, so
adding one needs a protocol version bump.

**Opening order:** room ID check → id check → AES-GCM decrypt → strict schema validation → inner room
must match → signature check → future-timestamp check (max 1 h skew) → `(sender, seq)` uniqueness.

## Wire frames

All frames are JSON over a single Trystero action, validated by `parseFrame` before use.

| Frame | Purpose |
| --- | --- |
| `hello {from, ts, sig}` | Proves which identity is behind a transport peer id. Signed over room ID and the sender's own transport id, so it can't be replayed on another connection. |
| `sum {s}` | "Here's what I hold." Per sender: contiguous high-water mark `c` plus extra seqs `x` above it. |
| `ev {e[], s?}` | Sealed events (max 100). `s:1` marks a reply to a summary. |
| `sd {n}` | End of a summary reply. Clears the "syncing" indicator. |
| `ack {ids}` | "I have stored these." Drives the `sent` state. |
| `typ {on}` | Typing indicator. Never stored. |

## Sync (store-and-forward)

Each event has coordinates `(sender, seq)`, where `seq` counts up from 1 per sender per room.

1. On connect (and every 15 s) each peer sends a `sum` of what it holds.
2. The receiver replies with every live event the summary doesn't cover (`missingFrom`), oldest first by
   Lamport clock, in batches of 100, then `sd`.
3. New live events are also pushed eagerly: the author sends to every connected peer, and a receiver
   forwards to peers that aren't the author, aren't the source and haven't acked it. That covers
   peers with no direct path to the author. Sync replies are never re-broadcast.

There are no forwarding loops by construction: summary replies only go back to the requester, and
eager forwards are de-duplicated by id and acks. Gaps are handled exactly (`x` lists the extras), so
out-of-order arrival converges. Tests check convergence under shuffled delivery.

**Ordering** in the UI is `(lamport, ts, id)`: causal where it can be, deterministic everywhere.

**Expiry:** an event with `exp` in the past is stored as a **tombstone** (coordinates only). Tombstones
count as held in summaries, so expired content can't come back from a stale peer, and a peer receiving
an already-expired event stores only the tombstone.

**Bounds:** at most 20,000 live events per room. Beyond that the oldest become tombstones. Own events
still waiting to send are never pruned.

## Delivery states

| State | Evidence required |
| --- | --- |
| pending | persisted locally, no peer has acked |
| sent | at least one peer acked storing it (`ack`) |
| delivered | a signed `receipt` from every other known member |
| read | a signed read `receipt` from every other known member (read receipts can be turned off) |

Receipts are ordinary signed, encrypted events, so they sync through other members too: Alice learns
Bob got her message even if they're never online together. All of this is computed at read time in
`messaging/view.ts`, which is a pure function, so arrival order doesn't matter.

## Transport and reconnection

`network/trystero.ts` implements `RoomTransport` over Trystero 0.27 with the Nostr strategy:
`password` = derived signalling password, Trystero identity `none` (our own Ed25519 identity is the
one that counts), STUN configurable, TURN supported but off by default. Trystero handles relay
reconnects and re-announcing. `RoomEngine` adds its own rejoin with exponential backoff and full
jitter (2 s doubling to 2 min) when it has no peers, plus an immediate retry on `online`,
`visibilitychange` and `pageshow`. Browsers suspend background tabs, so the app assumes connections
die whenever it's hidden.

To add a strategy (self-hosted relay, MQTT, a mailbox), implement `TransportFactory` and pass it to
`AppController`. The messaging core doesn't change.

## Storage

IndexedDB database `sotto`: `self` (identity, profile, settings), `rooms`, `events` (indexes:
`room`, `[room, from, seq]`). Each outgoing event is written **before** it's sent. The outbox is
"own events without `acked`". A Web Lock keeps the engine running in one tab only, so sequence numbers
can't collide.

## Extending

- **New message type:** add it to `EventType`, `BodyByType` and `validBody` in `protocol/schema.ts`,
  project it in `messaging/view.ts`, render it in `ui/`. Bump `PROTOCOL_VERSION` if old clients
  must not drop it.
- **New transport or mailbox:** implement `TransportFactory` (`network/transport.ts`). A mailbox can
  act as a peer that answers `sum` with stored `ev` frames. It only ever sees ciphertext.
