# Roadmap

In priority order. Each item should ship with tests and a note in TESTING.md saying how it was verified.

## v0.1: prove it on real devices, round out messaging

1. **Physical-device verification** of the checklist in docs/TESTING.md, on public relays: Android
   Chrome, iPhone Safari (browser and Home Screen), desktop, mobile-network NAT. Fix what breaks.
2. **Connection diagnostics:** a "can't connect directly" state when relays are reachable but WebRTC
   fails, with a plain explanation.
3. **Media reliability**. Prioritise text during large transfers, clean up interrupted uploads and
   verify audio and video formats on real devices.
4. **Disappearing messages**. Extend snap expiry controls to ordinary text.
5. **QR invite codes** for in-person sharing (a camera scan instead of pasting a link).
6. **Local search, mute, archive.**

## v0.2: reach and reliability

7. **Mailbox interoperability.** Exercise optional Nostr and Blossom delivery on independent
   providers, add pagination and test retention and rate limits in busy rooms.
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

Public feeds, calls, AI features, monetisation and native apps.
