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

Each **device** has one local Ed25519 signing keypair (via `@noble/curves`, so it behaves the same on every browser).
The public key is the sender ID. The secret key never leaves the device except through an explicit
identity backup or encrypted chat transfer.

Each **room** is one random 32-byte secret. Everything else derives from it:

| Derived value | How | Who sees it |
| --- | --- | --- |
| room ID | `SHA-256("sotto/v1/room-id" ‖ secret)[0..16]` | peers, relays (hashed again by Trystero) |
| message key | `HKDF-SHA256(secret, info="sotto/v1/enc")` → AES-256-GCM | members only |
| signalling password | `HKDF-SHA256(secret, info="sotto/v1/signal")` | given to Trystero |

The signalling password and the message key are independent: knowing one doesn't give the other.

A room's secret can be replaced (see [Admins and key changes](#admins-and-key-changes)). The room ID never
changes: it stays the one derived from the first secret. The value derived from a later secret, its
*topic*, names that key and is where peers meet over WebRTC.

## Invite links

`https://host/path/#join=<secret>&n=<inviter name>&t=<title>`. The fragment is never sent in HTTP
requests or Referer headers. The app reads it once, stores the room, then `history.replaceState`s it
away. `n` and `t` are display hints only, shown until real data syncs. `c` is the public key of whoever
made the room. Once the room's key has changed, `r` gives the room ID and `l` the room's Lamport clock.
A link never changes the key of a room this device is still in.

## Admins and key changes

`src/messaging/admin.ts` replays signed `admin` events in the order (lamport, ts, id) and works out who is
an admin, who is in the room and which key is current. The root of trust is the room's creator, stored
once in `RoomRecord.creator`: ourselves for a room we made, `c` from an invite, or for rooms older than
this feature the author of the earliest event. An `admin` event counts only if its author was an admin
at that point. The creator can't be removed or demoted.

| `op` | Body | Effect |
| --- | --- | --- |
| `key` | `base`, `next`, `boxes`, `remove?`, `lock?` | New room secret. `boxes` maps each person who stays to the secret sealed to their identity key. |
| `prev` | `secret` | First event under a new key: the previous secret, so newcomers can read older history. |
| `open` | | Unlock |
| `admin` | `who`, `on` | Make or unmake an admin |
| `add` | `who`, `name` | Let someone in, including someone removed earlier |
| `invite` | `who`, `box` | Invitation to a different room, readable only by `who`. Any member can send one. |

- **Sealing.** `box` is an ephemeral X25519 exchange with the recipient's Ed25519 key converted to X25519,
  HKDF-SHA256 with the room, purpose and recipient bound in, then AES-256-GCM (`src/crypto/box.ts`).
- **Changing over.** A `key` event is written under the old secret, which everyone has. The author and each
  recipient then write only under the new one. They stay on the old connection for two seconds to pass the
  change on, answering summaries with admin events only, then rejoin at the new topic. Someone with no box
  leaves (after half a minute, if nobody removed them, in case a crossing change does include them): their
  history stays readable and nothing more is sent or fetched.
- **Who counts.** After a change, the people in the room are those it has a box for, those an admin adds, and
  (unless locked) anyone who writes under the current key, because they were given a new link. Everyone else is
  hidden and never given a key, even if their profile turns up later at an old address: it could be someone
  removed, under a new name. So a person who joins at the moment the key changes needs a new link. A change
  without a box for the creator is ignored.
- **Two at once.** Changes form a tree by `base` and `next`. Everyone settles on the longest path from the first
  key, then the earliest `ts`. Removals count wherever they are. If someone removed still has the winning key, or
  a lock was on a losing path, the change is repeated: by its author ten seconds later, once a
  member or relay has shown them what was said under the winning key (or after a minute without one), or by any
  other admin after one to two minutes. The app also reads the mailbox before any admin change, and refuses when offline.
  Keys on losing paths are kept, so nothing written under them is lost. Someone added while another admin changes
  the key may have to be added again. Without offline delivery, admin changes need another member online.
- **People who were away.** For 90 days after a change, each device also watches the mailbox addresses of
  up to five earlier keys. It collects what people who haven't heard yet still write there and leaves the admin
  events again every two days unless another member already has. A missing `prev` is supplied by any admin.
- **Links.** A link with an unknown key for a room this device is in is only used after a short wait for the
  change to arrive by itself, and then only if the person agrees. They can switch back with another link.
- **Home Screen handover** finishes only once the current and earlier addresses have all been read.
- **Older versions** don't know the `admin` type and reject it. They stay at the old address and see
  nothing new until they update, then catch up as above.

`RoomRecord.keys` holds earlier secrets and `StoredEvent.k` the topic of the key an event was written under.

## People and devices (protocol v3)

A profile's `personKey` identifies the person and determines the safety code. The local
`identity` key signs events and owns the sequence counters. On first boot of an older
profile, Sotto copies the existing public key into `personKey`. Both roles use the same
key on a primary device. This preserves old signatures, invite secrets and member IDs.
Only a primary may export or move that identity. Restoring an identity resets both roles.

The optional signed `device` frame accompanies ordinary summaries. It uses the label
`sotto/v3/device-hello` plus a newline and canonical JSON of room ID, transport peer ID
and timestamp (keys `room`, `peer`, `ts`). The receiver checks the signature, room,
live session and 24-hour clock window, rejecting conflicting hello identities. The last
proof per signer is cached in the room, bounded to 256 entries and verified on load.
The cache records past support, never online presence. A connected session without its
own proof blocks compatibility, even if an older proof exists. An ordinary hello alone
invalidates prior evidence for a returning signer. Summaries repeat the proof to tolerate loss.

Chat details checks known signers (including pruned history), profiles and active peers.
Members without proofs remain unconfirmed. This check only indicates support for the
identity handshake. It cannot authorise linked traffic. Clients still send the original
hello and v2 capabilities, and no v3 message envelope is valid.

A room-specific device certificate signs the label `sotto/v3/device-certificate` plus
a newline and canonical JSON of `room`, `person` and `device` with the person key.
The verifier requires the expected room and an independently authenticated device signer.
The certificate code is preparatory. No certificates travel over the wire yet. Room startup
rejects linked credentials until admission, revocation and per-person behaviour are available.

## Message envelope (protocol v1 and v2)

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

### Version 2 extensions

Ordinary chat, game invitations and moves, profiles, reactions, room titles and chat receipts keep
their v1 encoding. Room key derivation, room ID and hello proofs stay on their original labels.
Peers advertise v2 with a `caps` frame before each summary. Peers without that capability receive
only v1 events, including on eager sends, retries and forwards. Legacy clients ignore the extra frame.
Version 2 envelopes carry the new event types below. The signed inner version must match the envelope.
AAD and signatures use the corresponding version in their domain labels. Each event type is valid
under exactly one version. All events use the same clocks, persistence, acknowledgement and sync path.

| Event | Use |
| --- | --- |
| inbox | Signed per-room X25519 public key. `fs: true` marks a random rotating key (format 3) |
| part | Up to 15,000 base64url characters of media |
| snap | Ordered list of 1–96 unique part IDs, validated format, mode, caption and optional target or reply. `enc: 3` marks a format 3 direct payload |
| opened | Opening receipt: `{target}` in public for room snaps, or `{box}` (a direct payload only the snap's sender can open) for direct snaps |
| thread | Game root ID, discussion text and optional winning entry ID |
| admin | See [Admins and key changes](#admins-and-key-changes) |

Photos are redrawn to a canvas, scaled to at most 1080 pixels per side and exported as JPEG.
Voice and video use MediaRecorder. The sender publishes parts first and the manifest last.
All parts must belong to the same signer, precede the manifest in sender sequence and match its
expiry. Missing parts wait for sync. Frames are split by both event count and encoded size.
Closing the app mid-send may leave unreferenced parts in history until expiry or pruning.
A one-opening viewer commits its signed opening receipt before showing the media. Expiring manifests,
parts and opening receipts share a deadline. The engine replaces expired records with tombstones.

### Direct snaps (format 3, forward secret)

Each device keeps random per-room X25519 inbox keys in its room record. It starts a new key daily,
publishes it as a signed `inbox` event with `fs: true`, and deletes keys after eight days (seven days
of relay retention plus a margin). Identity backups omit these keys. An explicit chat move includes unexpired keys.

Every payload uses a fresh ephemeral X25519 key and a fresh 32-byte content key K
(see `crypto/direct.ts`):

```
header = recipientInbox(32) | senderInbox(32) | ephemeral(32)
wrapR  = AES-GCM(HKDF(X25519(eph, recipientInbox), salt=room, "sotto/v2/direct3/recipient/<from>/<to>" | header), K)
wrapS  = AES-GCM(HKDF(senderInboxSecret,           salt=room, "sotto/v2/direct3/sender/<from>/<to>"    | header), K)
body   = AES-GCM(K, captionLength(2) | caption | media, aad=header)
blob   = header | wrapR | wrapS | iv | body
```

The ephemeral secret is discarded after sending. Once both devices delete the named inbox keys,
nobody can open the payload again, even with the device seed. wrapS lets the sender preview their
own snap with their (also rotating) inbox key. Both identities are bound into the labels, so a
member who republishes someone else's ciphertext under their own name can't get it opened.
A sender only writes format 3 to a recipient whose latest inbox event has `fs: true`. It refuses
older recipients and never falls back.

Before publishing any parts, the sender checks the earliest known signed announcement of the
recipient's current key. Its estimated remaining lifetime must exceed 24 hours plus one hour of
clock skew. Only the engine rotates keys. The mailbox never republishes an expired inbox to
refresh its timestamp. Private sends support once, ten and day. Older private Keep manifests
remain readable while their keys exist.

Format 2 (static keys derived from the device seed with `sotto/v2/inbox`) is still readable and
never written. Snaps without `enc` use it. For these, select the peer's latest legacy announcement
without `fs` even if a newer rotating key is available. The legacy announcement must still be in
the room history.

### Opening receipts and deletion

Room snaps get a public `{target}` receipt, as before. Direct snaps get a private `{box}` receipt:
a format 3 payload addressed to the snap's sender whose plaintext is the snap ID. Other members
see that the recipient opened *something* privately, but not which snap. Sender and recipient
record the opening in `openedDirect` in their room record, dropped at the snap's expiry.

After a one-opening or ten-second snap is opened:
- **Direct:** the recipient replaces the parts with tombstones straight away. The sender does the
  same when the private receipt arrives.
- **Room:** only the device that opened it drops its own parts. The sender and other members
  keep theirs until expiry, because other members still need to open it.

Relaying members can't read the private receipt, so they keep direct ciphertext until expiry.
That's the cost of keeping openings private.

Other room devices store and relay the ciphertext. This design is experimental and needs independent review.

## Wire frames

All frames are JSON over a single Trystero action, validated by `parseFrame` before use.

| Frame | Purpose |
| --- | --- |
| `device {v:3, from, ts, sig}` | Signed device identity handshake for this room and transport session. |
| `caps {v:2}` | This peer can receive v2 events. |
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
eager forwards are de-duplicated by id and acks. Summaries include up to 512 extras per sender. Each reply includes at most
2,000 events. The sender also skips IDs already acknowledged or supplied by that peer on this connection,
so permanent gaps don't cause the same page to repeat. Disconnecting clears that cache.

**Ordering** in the UI is `(lamport, ts, id)`: causal where it can be, deterministic everywhere.

**Restored identities:** a room joined by link after importing a backup starts with
`recovering: 'syncing'`. Nothing is published until a peer has sent a summary and its history. The
summary's entry for our own key gives the last sequence number used, including expired events. Then
the profile and a new inbox key go out. A peer that has never seen our events can't supply it.

**Expiry:** an event with `exp` in the past is stored as a **tombstone** (coordinates only). Tombstones
count as held in summaries, so expired content can't come back from a stale peer, and a peer receiving
an already-expired event stores only the tombstone.

**Bounds:** at most 20,000 live events per room. Beyond that the oldest become tombstones. Own events
still waiting to send are never pruned.

## Delivery states

| State | Evidence required |
| --- | --- |
| pending | persisted locally, awaiting transfer |
| queued | a configured relay accepted the encrypted packet and its requested lifetime has not elapsed |
| sent | at least one peer acked storing it (`ack`) |
| delivered | a signed `receipt` from every other known member not marked inactive on this device |
| read | the same, with a signed read `receipt` (read receipts can be turned off) |

Receipts are ordinary signed, encrypted events, so they sync through other members too: Alice learns
Bob got her message even if they're never online together. All of this is computed at read time in
`messaging/view.ts`, which is a pure function, so arrival order doesn't matter.

A member can be marked inactive in chat details. This is stored in the local room record and never
sent. It ends when they come online or an event they wrote later arrives. Inactive members are also
left out of the linked-device compatibility check. They keep the room key and can still read the room.

## Room games

The projection indexes each invitation and its valid move chain by root ID. Only invitations
appear in the main conversation. Each game has its own discussion, and turn badges derive from
the current board or table. Creative games use a sketch, caption photo or hunt prompt as the
root. The host's first award selects the winner. Games can proceed independently and resume after sync.

A round starts with an ordinary chat invitation. Each move is a readable chat reply to the previous
move or invitation. No additional frame or event type is needed. Older clients display the conversation
as text. `messaging/games.ts` replays messages in the same order as the room view, checking the sender,
turn, exact move text, board bounds, occupancy and game outcome. The host moves first. The first legal
opponent move claims the other seat. Competing branches can temporarily disagree while offline.
Only the first legal reply to each move survives replay. A round needs its full chain of messages
to remain playable, so pruning the invitation or an earlier move can end the round.

### Chess and checkers

The creator starts as White or Red. Moves use fixed board coordinates, regardless of display
orientation, for example `🎲 Chess e2–e4`, `🎲 Chess b7–a8=N` and `🎲 Checkers a3–b4`.
The protocol adapter in `src/protocol/boards.ts` validates these exact messages locally.
Chess uses chess.js with automatic draws for repetition, 50 moves, insufficient material and
stalemate. Checkers stores each jump separately. When a further capture is required the same
seat retains the turn and only the jumping piece can move. Crowning ends that turn. Repetition
and 40 turns per player without captures or advancing a man are draws. Once both seats are
taken, either player can resign by replying to the current move. Spectators cannot resign.

The room projection reuses its previous game index while the ordered IDs of all game messages
are unchanged. IDs cover the signed content, including the reply target. Late arrivals, pruning
and reordered branches trigger a fresh replay. No board state is trusted from another device.

### Card tables

`messaging/cards.ts` uses the same signed chat and reply fields. Join messages reply directly to
the invitation. The host's deal names one (Rummy only) to four distinct join message IDs from this invitation
and replies to the last. This freezes seats despite out-of-order joins. Missing joins delay replay
until they arrive.

Replay recognizes the former Shithead invitation as Palace. For old games the host's exact
legacy deal must reference distinct legacy joins from that invitation. The deal message ID seeds
the initial deck and a draw message ID seeds each Crazy Eights recycle. Legacy joins alone never
seat players for a new deal. Undealt tables require those players to rejoin with signed shares.

For new deals, every seated player contributes a seed share: an Ed25519 signature over
`sotto/v1/cards-seed\n<round id>`. Joins carry theirs (`🎲 Joined the table · <share>`) and the deal
carries the host's (`… · Seed <share>`). Replay verifies each share against the sender's key and
ignores joins or deals with a bad one. The deck seed is SHA-256 over
`sotto/v1/cards-deck`, the round ID and the shares in seat order. Ed25519 signatures are
deterministic, so nobody can reroll their share, and nobody can predict another player's share
without their key. Message IDs no longer affect the deal, so neither the host nor a drawing player
can regenerate messages until a favourable shuffle appears. Pile recycles use the deck seed plus a
counter. The host can still pick which of several waiting joins to seat, which changes the deal,
but can't otherwise steer it.

This is fair dealing, not secret dealing. Room members can reproduce the hands, including
face-down cards. Hidden hands would need a dealer-free scheme such as SRA mental poker.

A 🎲 reply into a game that replay doesn't accept (usually a second move for the same turn after an
offline fork) stays in that game's history, marked `superseded`, instead of appearing in chat.

Each action must reply to the last accepted action and come from the current seat. Replay compares
the text to the exact legal options for that hand. Draws, pile recycling, failed flips, automatic
refills, turn changes and results are derived locally. Spectators cannot claim seats after dealing.
The table has no live host dependency after dealing, but every seated player must take their own turns.

Teen Do Paanch (3-2-5) plays three hands in one table. Each hand is shuffled from the deck seed plus its number,
and cards owed from the hand before are drawn unseen from the same seed. The card given back is named in the signed
move, but the interface shows it only as "Gave back a card".

Two people can play with the computer in the third seat. As in Ludo, the host's start message names the computer seat and
its turns aren't messages: `rateTeen` chooses the same play on every device from what that seat can see. `teenAt` rebuilds
the table at any earlier play, which is how the screen shows those turns one at a time. While cards are being played, the
move history is hidden, because remembering them is part of the game.

`ui/components/teen/` draws that table. All thirty cards are always on the page. `layout.ts` works out where each one
belongs from the state of the game, and `Stage.tsx` moves it there, so dealing, playing, swapping and collecting are the
same mechanism. Artwork, sounds and particles are generated, with nothing to download. Face-down cards never carry
their value in the page.

Ludo (`messaging/ludo.ts`) uses the same lobby, seats and seed as the card games. Roll number *n* is a hash of the
seed and *n*, so nobody can choose or reroll it, though a modified app could look ahead. The host's start message
names how many seats the computer takes. Computer turns aren't messages: every device works them out as part of the
move before them, so `choosePiece` and the dice are game rules, and changing them would change games in progress.

`callsFor` in `messaging/calls.ts` decides who is notified. Everyone playing hears about joins, the start and each
finished turn, and the whole chat hears about a new game or how it ended. A guess notifies whoever drew. The drawer's
answer, or the right guess, notifies everyone who guessed. A message in a game's chat notifies the other players.

A browser can drop its push address without telling anyone. The app checks on every return to the foreground, and
announces a new one to its chats.
Chrome on Android drops every site's address, installed apps included, soon after
Chrome itself is opened while Chrome's own notifications are off. The page is still told `granted`, so the app warns
when it finds its address missing.

### Imported chats

`app/whatsapp.ts` reads WhatsApp's exported text and `app/unzip.ts` reads its zip in slices, with a size limit on every
file. `storage/imports.ts` keeps the result in a separate IndexedDB database, `sotto-imports`. Imported messages are
unsigned, so they never become events, enter a room or reach the network. On Android the manifest's `share_target`
posts the file to the service worker, which stores it for the import screen and redirects there.

### Against the computer

`messaging/solo.ts` rebuilds a game from its list of moves with the same rules as rooms, and
`messaging/bots.ts` picks the next move. Card players see only their own hand and the table. Solo
games are saved in localStorage and never create events or touch the network.

## Transport and reconnection

`network/trystero.ts` implements `RoomTransport` over Trystero 0.27 with the Nostr strategy:
`password` = derived signalling password, Trystero identity `none` (our own Ed25519 identity is the
one that counts), STUN configurable, TURN supported but off by default. Trystero handles relay
reconnects and re-announcing. `RoomEngine` adds its own rejoin with exponential backoff and full
jitter (2 s doubling to 2 min) when it has no peers, plus an immediate retry on `online`,
`visibilitychange` and `pageshow`. Browsers suspend background tabs, so the app assumes connections
die whenever it's hidden.

To add a strategy (self-hosted signalling relay or MQTT), implement `TransportFactory` and pass it to
`AppController`. The messaging core doesn't change.

## Storage

IndexedDB database `sotto` version 2 adds `clocks` alongside `self` (identity, profile, settings), `rooms`, `events` (indexes:
`room`, `[room, from, seq]`). Each event, room record and clock update commits in one transaction **before** sending.
On open, the engine takes the maximum counters from the room, saved clock and stored events, including
tombstones. Deleting a room retains its counters keyed by room ID and local public key, without the
invite secret or message contents. This only protects rejoins on the same browser profile. Clearing site
data, restoring an identity elsewhere or deleting a room before this upgrade can lose those counters. The outbox is
"own events without `acked`". A Web Lock keeps the engine running in one tab only, so sequence numbers
can't collide.

Version 3 adds a `transfer` store. An empty installation persists a receiving key pair.
The source stops the room engines under its tab lock and records the destination code before
taking a consistent snapshot. A paused browser skips engine startup on reload. The snapshot
includes the current identity's clocks even for deleted rooms. Import validates records,
derives room IDs and reconstructs live event bodies from verified envelopes. One transaction
checks the receiving code and empty destination, installs the snapshot and consumes the key.
Neither the room protocol nor invitation links carry transfer data.

## Extending

- **New message type:** add it to `EventType`, `BodyByType` and `validBody` in `protocol/schema.ts`,
  project it in `messaging/view.ts`, render it in `ui/`. Bump `PROTOCOL_VERSION` if old clients
  must not drop it.
- **New transport or mailbox:** implement `TransportFactory` (`network/transport.ts`). A mailbox can
  act as a peer that answers `sum` with stored `ev` frames. It only ever sees ciphertext.


## Optional mailbox adapter v1

The AppController attaches one Mailbox to each room unless it is turned off in Settings or for that room. WebRTC still sends immediately.
The adapter reads committed events authored by this device after the room's starting sequence, plus
the latest profile and public inbox key. It wakes on send, resume and an open-app 30-second timer.
This is a separate transport format. Existing WebRTC frames, signed events, key labels and
version negotiation are unchanged.

HKDF-SHA256 from the invite secret with a zero salt and independent labels `sotto/mail/v1/tag`
and `sotto/mail/v1/key` yields a 32-byte topic and a 32-byte encryption key. Each regular Nostr
kind 4578 event has a fresh Schnorr signer, a hex topic tag t and an expiration tag in seconds.
Content is base64url of a random 12-byte nonce and AES-GCM ciphertext including its tag. The
encrypted JSON contains v=1, until in milliseconds, one signed sealed event and optionally a
file reference. The deadline is capped by both the signed timestamp plus seven days and expiry.
Up to five relays can be configured. Each packet is signed once and offered to all of them until each
accepts it, and every relay is read. Relays return newest first and cap replies at their own limit, so
the client asks for older pages until one adds nothing (at most 5,000 packets). After a clean sync it
asks again from ten minutes back. A packet retried after 30 seconds is signed again, because readers
select by signing time. An unreachable relay rests for 30 seconds, doubling to 15 minutes, while
another works. Copies still owed to a relay are held in memory only. The first relay OK sets
queuedUntil locally. It never sets acked or clears the direct outbox.

For a snap, the file is the ordered JSON array of already sealed parts, encrypted in the same
nonce-prefixed format with an independent random 256-bit key. Only the packet contains the
file key, ciphertext SHA-256 and size. A separate random signing seed authorizes Blossom upload
and later deletion. Downloads are bounded and checked against the digest and manifest part IDs.
The engine applies its ordinary signature, room, duplicate, sequence and expiry checks to each
part and the manifest. Room members still need the recipient's private key for direct media.

Files are uploaded to every configured media server (at most three) and queued once one has them. Readers
try each in order, moving on after a failure or four seconds. Deletion is retried until all confirm it.

## Notifications v1

A `PushSubscription` address and a VAPID key pair made for it travel as a second kind of mailbox packet:
`{v: 1, until, push: {from, ts, sub, sig}}`. `sig` is Ed25519 over `sotto/push/v1`, the room ID and the
canonical notice. `sub: null` withdraws it. The newest notice per person wins. Older clients fail to
parse this packet and skip it, so events, frames and `PROTOCOL_VERSION` are unchanged. Addresses are
sent again every two days while the app is used.

Once a relay accepts a chat message or snap, the sender builds `{r, n, t?, e?, k?}`: room ID, sender name,
group title and the sealed event, or no event if it exceeds 3,993 bytes. Once a room's key has changed, `k`
is the current secret sealed to the recipient, whose app may have been closed since. Only members who have
introduced themselves are notified. It is encrypted to the
subscription (RFC 8291), authorised with its VAPID key (RFC 8292) and posted to `push-forwarder/`,
because push services refuse cross-origin requests. Messages queued together make one notification.
A connected recipient gets four seconds to confirm receipt first. A 404 or 410 forgets the address.

The service worker (`src/pwa/sw.ts`) reads the room secret from IndexedDB, opens and verifies the event
and shows it, under the name this device knows its author by. Someone unknown shows as "Someone new" if they
used the current key and the room isn't locked, otherwise only "New activity" appears. It never writes to the database. The message itself still arrives through the mailbox.

Settings can send a test notification (`{"test":true}`) to this device through the same forwarder and push
service. Chat details shows which members have given the chat an address. When the app is hidden,
the mailbox uploads anything just written at once, so sending and leaving still notifies.

## iPhone Home Screen handover

iOS gives a Home Screen app its own empty storage. The only thing that reaches it is the `start_url`
in the manifest, so `pwa/install.ts` adds a `data:` manifest whose address ends in `#move=<handover>`:
the identity seed, profile, and each room's secret and last known sequence number. iOS keeps the first
manifest it sees in a page and ignores later changes (checked on the iOS 27.1 simulator). For that reason:

- `index.html` ships without a manifest and one is added at runtime on every platform.
- On iPhone it waits until there is a chat. When the list of chats changes, the next screen change reloads the page.
- A later rename, and any later messages, are recovered from the room itself.

An installed app with no chats takes the handover on launch. Its rooms start as `recovering`, so nothing
is sent until a relay has been read in full or a member has synced. Own events are accepted from relays
only in that state. The newest own profile event wins over the handed-over name. Later launches ignore
the address, and so does everything except an installed iPhone app: Android opens links inside installed
apps, where one could plant an identity.

Two active copies would reuse sequence numbers. The app publishes a signed claim (random ID and time)
in the encrypted mailbox. A copy that sees a newer claim for its own identity stops sending and shows
where Sotto moved. **Use it here instead** makes a newer claim. Copies that could have been replaced
wait up to four seconds for the first relay check before sending. Limits: if relays are unreachable for
that long, or a room has offline delivery off, both copies can send and members reject the clashing
message. The same can happen if the last thing sent from the browser expired before the app first opened.
Relays keep packets for a week, so after a longer break the numbering skips ahead by 100,000 instead of
guessing, and a copy that wasn't opened while a claim was on the relays won't know to pause. Chats joined
later by an app that took over also read the relays first, since the other copy may have been in them.
