# Roadmap

In priority order, agreed December 2026. Each item should ship with tests and a note in TESTING.md
saying how it was verified.

## 1. Messages arrive (now)

No new games or snap features until this section is done.

1. **Reliability fixes.** Bounded clocks, safe restore from a backup and inactive members. Done.
2. **Mailbox on several relays.** Publish to and read from two or three independent relays, and page
   past the 500-packet limit. Done.
3. **Offline delivery on by default**, with a switch in Settings and per chat. Done for text and games.
   Photos, videos and voice notes need a media provider: test Blossom servers and choose one.
4. **Real devices.** Work through the physical checklist in docs/TESTING.md for a week, on two phones
   over mobile data. Add TURN if connections fail, and a clear "can't connect directly" state.
5. **Web Push**, strictly opt-in, through a small replaceable forwarding service that stores nothing.
   This ends "no servers": update README, SECURITY.md and the rule in AGENTS.md in the same change.
   On iPhone it needs Sotto on the Home Screen.

## 2. One person, several devices

Write `docs/LINKED_DEVICES.md` and have a person review it before any more protocol code. Items 7 to
9 ship together. The person/device split and compatibility check are already in place.

6. **Design document:** certificates, revocation, private device room, history transfer.
7. **Linking by QR code** with history transfer and an optional recovery phrase.
8. **Device list and disconnecting.**
9. **Per-person** receipts, read state, game seats, presence and snap openings.
10. **Browser to installed app** as a linked device, replacing the file transfer as the main route.

Settled rules:

- Only the original device, or one restored with the recovery phrase, can link or disconnect devices.
- Recovery restores the person key. The new phone always creates its own device key, so two phones can
  never share one set of sequence numbers.
- A revocation names the last sequence number accepted from that device. Without it, a stolen device
  can backdate messages. A revoked device key is never reused.
- Existing users keep their current key and safety code.
- Linked devices stay out of a room until every active member supports them. The app names who is missing.
- Disconnecting says plainly that the device can still read the room until its keys change.

## 3. Stronger rooms

11. **Room key changes:** remove members, revoke devices fully and cancel old invite links.
12. **Encrypted backup** of identity and room secrets on Nostr relays.
13. **Passkeys**, only on a permanent address (see below).
14. **Independent security review** before inviting people beyond friends.
15. Evaluate MLS (RFC 9420), and encrypted local storage.

## Later

QR invites, disappearing text, search, mute, archive, larger rooms.

## The web address

Browser storage and passkeys belong to one exact address. `github.io` is fine while a few friends are
testing. Move to a permanent address before passkeys, and ideally before inviting more people, because
every user has to transfer their chats when it changes. Until then, treat every other GitHub Pages
site on the same account as able to read Sotto's data, and don't host untrusted scripts there.

## Not planned

Public feeds, calls, AI features, monetisation and native apps.
