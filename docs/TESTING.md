# Verification

Three kinds of evidence, kept separate on purpose. Nothing here claims more than was actually run.

## 1. Simulated (Vitest, Node, in-memory network)

`npm test` runs 137 tests in about 3 s. The `MemoryHub` stands in for relays and WebRTC. It can
shuffle delivery order and block specific peer pairs.

| Area | What's proven | File |
| --- | --- | --- |
| Encryption | round-trip; sender, type and text absent from the envelope; wrong key fails | `crypto/crypto.test.ts` |
| Tampering | flipped ciphertext caught by the id check; recomputed id still caught by AES-GCM; envelope moved to another room rejected | `crypto/crypto.test.ts` |
| Authentication | a member re-encrypting a signed payload under another member's name is rejected; hello proofs bound to the transport id | `crypto/crypto.test.ts`, `messaging/engine.test.ts` |
| Direct snaps | format 3 opens for sender and recipient only; replay under another sender, recipient or room fails; fresh ephemeral key per payload; unreadable once inbox keys are deleted, even with the seed; legacy format 2 still readable | `crypto/crypto.test.ts` |
| Snap lifecycle | private receipt hides the target from relays; sender learns of the opening; one-time media removed at both ends; room snaps removed only for the opener; nine-day absence and retry, repeated announcements, legacy inbox lookup after upgrade, room-only Keep, daily inbox rotation and eight-day deletion; bounded receipt and snap shapes | `messaging/snaps.test.ts` |
| Schema | strict validators: unknown fields and types, sizes, control characters, emoji, colours, frame shapes | `protocol/schema.test.ts` |
| Sync algorithm | summaries with gaps, exact missing sets, tombstones counted as held | `messaging/sync.test.ts` |
| Long history | 3,000 events sync despite a missing first sequence and capped summaries | `messaging/sync.test.ts` |
| Recovery | Rejoin after deletion, stale counter recovery and failed transaction rollback | `messaging/engine.test.ts`, `storage/store.test.ts` |
| Chess and checkers | seats, turn order, competing replies, replay reuse, castling, en passant, promotion, mate, forced jumps, crowning, blocked wins, draws and resignation | `messaging/boards.test.ts` |
| Cards | 60 complete deals across 3–5 seats plus 40 Rummy games with 2–5, sets and runs, draw before discard, lay-offs, points, legal plays, late joins, forged turns, seed shares and deal-ID independence, legacy table replay, mixed-format rejection, original and current reshuffles, wild suits, burns, passes and blind flips | `messaging/cards.test.ts` |
| Room games | Legal turns, competing replies, draws, wins, gravity and full columns | `messaging/games.test.ts` |
| Home Screen handover | malformed addresses refused; claims bound to their room; the app continues from relays with nobody online, takes a later name, reuses no number, and the old copy yields; long breaks skip ahead; a photo that won't download doesn't block sending | `app/handover.test.ts` |
| Backoff | exponential growth, jitter, floor, reset | `messaging/sync.test.ts` |
| Two peers | messages, profiles, acks; pending → sent → delivered → read only on evidence; read receipts can be turned off | `messaging/engine.test.ts` |
| Three-device gossip | A sends while B is offline → C holds it → A leaves → B wakes and gets it from C → A later learns B's receipt via C | `messaging/engine.test.ts` |
| Partial mesh | B has no path to A (blocked pair) and still gets live messages via C | `messaging/engine.test.ts` |
| Duplicates and loops | 5-peer mesh: each message stored once, traffic settles | `messaging/engine.test.ts` |
| Out of order | shuffled delivery, 30 messages from 2 senders: all 3 devices converge to the same order | `messaging/engine.test.ts` |
| Durability | outbox survives an engine restart and flushes when a peer appears; sequence numbers stay monotonic across restarts | `messaging/engine.test.ts` |
| Untrusted input | garbage frames, wrong-key envelopes, replays, equivocation, future timestamps | `messaging/engine.test.ts` |
| Expiry | expired messages are removed, are not re-imported from a stale peer, and never reach a new peer | `messaging/engine.test.ts` |
| Media | v1 compatibility, strict v2 validation, byte-limited batches, direct relay through an offline recipient’s peer and expiry | `messaging/media.test.ts` |
| Mailbox | packet authentication, tamper rejection, size and URL bounds, duplicates and relay vs. peer evidence | `messaging/mailbox.test.ts` |
| Several relays | paging past a relay's cap, one relay down, refilling it later, no double delivery, re-signed late retries, against local relays over WebSockets | `app/mailbox.test.ts` |
| Device identities | primary key continuity, certificate scope, legacy fallback, downgrade, offline support and forged capability rejection | `messaging/devices.test.ts` |
| Reliability | implausible clock jumps, restored identity numbering, expired events and long history, inactive members | `messaging/reliability.test.ts` |
| Chat transfer | encryption, expiry, event verification, clocks and rollback | `app/transfer.test.ts` |
| Storage | the same contract tests against MemoryStore and IndexedDB (fake-indexeddb) | `storage/store.test.ts` |

## 2. Automated browser tests (Playwright, real Chromium, real WebRTC)

`npm run e2e` builds the production bundle and serves it next to a local Nostr relay
(`tools/dev-relay.mjs`). STUN is off, so peers connect over host candidates on one machine. Each
person is an isolated browser context with its own IndexedDB. Every test runs twice: at a 1280×800
desktop viewport and with Chromium's Pixel 7 phone emulation. The suite runs 52 tests. Most turn offline delivery off, because a relay would mask the direct path.

| Test | Covers |
| --- | --- |
| two people | invite link join; secret removed from URL; presence; real-time text; read ticks; typing indicator; quoted reply; reaction; HTML shown as text |
| three devices | the full store-and-forward story above, through the real UI, with tabs actually closed and reopened |
| Nostr and Blossom | non-overlapping sessions exchange text, view-once photo, reply and receipts, then exercise signed deletion after simulated expiry |
| notifications | address shared through a relay, encrypted push decrypted with separate code, real service worker verifies it and asks to show it. Display itself was checked by hand in desktop Chrome through Google's push service, not on phones |
| photo servers | the first configured server is always down, so each offline photo proves the fallback |
| offline delivery choices | on by default, already waiting messages go out, reconnect drains the queue, off per chat or in Settings persists across reload |
| offline queue | message sent alone stays pending through a page reload, then flushes when a peer joins |
| persistence | history survives reload; damaged invite links are refused with a clear message |
| device identity upgrade | legacy profile, safety code, chat continuity, two members, signed device compatibility |
| chat transfer | separate storage, same safety code and two members, pending delivery, reload and cancellation |
| restored backup | sending blocked until a member is online, then delivery as the same person with two members |
| inactive member | Read no longer waits for someone who left |
| static build | CSP meta present and strict; manifest installable; service worker served |
| cards | three isolated profiles join, deal and play Palace, Presidents and Crazy Eights, then verify the hand survives reload; two play Rummy |
| iPhone Home Screen | emulated: the icon address carries the person and chat to empty storage, a later rename follows, two members remain, the browser steps aside and can take back; links can't plant an identity elsewhere; unsent text survives slow relays |
| room games | Noughts and Crosses and Four in a Row, reload and rematch |
| chess and checkers | concurrent boards, forced capture, reload, checkmate, rematch and thread isolation |
| rejoin | delete, reload, rejoin and send while the other person is away |
| snaps | view-once reload, ten-second timer, stories, reactions, recipient selection across three profiles and switching from room Keep to private 24 hours |
| creative games | game discussion isolation, move history, drawing alongside a board (word choice, drawer can't guess, wrong then right guess), caption voting, photo hunt entries and winner |
| recording | synthetic microphone and camera, media preview and playback after posting |
| single tab | a second tab is blocked and can take over |

`npm run bench` measures 2, 5, 10 and 20 peers: see [BENCHMARKS.md](BENCHMARKS.md).

## 3. Physical devices and real networks: **not yet performed**

None of the following has been verified. Each needs a person with the devices:

- [ ] Independent relay and Blossom implementations, CORS, quotas, expiry, and server deletion policies
- [ ] Physical cameras, microphones, codec compatibility and recording permissions on mobile
- [ ] Android Chrome ↔ desktop Chrome over the internet with the **public** Nostr relays
- [ ] iPhone Safari (browser and installed to Home Screen) ↔ any other device
- [ ] Two phones on different mobile networks (carrier NAT, where failures without TURN are expected)
- [ ] App backgrounded and foregrounded on iOS and Android: reconnect and sync on resume
- [ ] Move a chat from Safari to an empty Home Screen app via Files. Check the safety code, two members and replies after reopening both apps. If storage is shared, verify the chats appear automatically.
- [ ] iPhone: tap an invite, rename, chat, add to the Home Screen. Same name and messages, two members. (Passed on the iOS 27.1 simulator only.)
- [ ] Notifications with the app closed, on Android and on an iPhone Home Screen app; tap opens the chat
- [ ] Install as a PWA on Android and iOS; offline launch of the app shell; update prompt
- [ ] Firefox desktop and Android
- [ ] Storage persistence prompts and behaviour per browser
- [ ] Screen reader pass (VoiceOver, TalkBack)

### Public mailbox relays, 21 December 2026

Run from one desktop in the UK with random data that expired after an hour.

- 35 relays probed with 13 packets of kind 4578, the largest about 16 KB. 22 accepted and returned all
  13. The rest were down, blocked the writes, or limited rate or size.
- `nos.lol`, `relay.primal.net` and `offchain.pub` still returned all 13 after four minutes.
- A production build using those three relays, in desktop Chromium: one browser sent five messages and
  closed, then a second browser opened and received all five.

Not shown: retention over hours or days, behaviour in busy rooms, or anything on a phone. No media
server was tested.

### How to run the physical checklist

1. Deploy a build (see README) or run `npm run dev -- --host` on your LAN.
2. On each device open the site, create or join a chat, and work through the list above.
3. Record device, OS and browser versions, network type, pass or fail, and notes in a new section
   below. Never mark an item passed unless you ran it.

## Not covered by any test yet

- Real public-relay behaviour (rate limits, relay churn, latency). This environment can't reach public
  relays.
- Reconnection after a real network change (Wi-Fi ↔ cellular). The backoff logic is unit-tested and
  resume hooks exist, but the end-to-end behaviour hasn't been observed.
- The PWA update flow and offline shell in a real installed app.
