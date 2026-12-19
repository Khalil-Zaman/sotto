# Roadmap

In priority order. Each item should ship with tests and a note in TESTING.md saying how it was verified.

## v0.1: prove it on real devices, round out messaging

1. **Physical-device verification** of the checklist in docs/TESTING.md, on public relays: Android
   Chrome, iPhone Safari (browser and Home Screen), desktop, mobile-network NAT. Fix what breaks.
2. **Connection diagnostics:** a "can't connect directly" state when relays are reachable but WebRTC
   fails, with a plain explanation.
3. **Images:** compress in the browser, send in encrypted chunks, show progress and full-screen
   previews; text always goes first. Decide whether media is relayed by other members or sent
   directly only.
4. **Disappearing messages UI:** a room setting (off / 1 h / 1 day / 7 days). The engine already
   enforces `exp` and tombstones. Add view-once photos with the same honesty about screenshots.
5. **QR invite codes** for in-person sharing (a camera scan instead of pasting a link).
6. **Local search, mute, archive.**

## v0.2: reach and reliability

7. **Optional encrypted mailbox nodes:** anyone can run one. A mailbox is a passive peer that holds
   ciphertext for a bounded time and answers sync, so messages arrive even when nobody else is online.
   Fits behind `TransportFactory` with no change to crypto or the messaging core. Candidate: publish
   sealed events as Nostr events to member-chosen relays.
8. **Optional TURN**, configured by deployers (already supported in config), plus docs for a cheap
   self-hosted coturn.
9. **Larger rooms:** Trystero `scale()` for multi-hop gossip beyond about 10 to 15 people.
10. **Web Push** through an optional, replaceable push relay (requires a server; strictly opt-in).

## v0.3: stronger security

11. **Member removal and key rotation:** new room epoch keys distributed pairwise, so removed members
    can't read new messages.
12. **Forward secrecy:** evaluate MLS (RFC 9420) for groups.
13. **Encrypted local storage** behind a passphrase or WebAuthn PRF.
14. **Multi-device identity:** link devices to one identity with per-device subkeys.
15. **Independent security review** before calling anything production-grade.

## Not planned

Games, feeds, stories, calls, AI features, monetisation, native apps. The message schema leaves room
for structured types later, but v0 stays a messenger.
