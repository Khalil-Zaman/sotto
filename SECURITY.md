# Security

Sotto v0 is a proof of concept that **has not been independently reviewed**. Treat it as
experimental. This document says plainly what it protects and what it doesn't.

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting (Security tab → "Report a vulnerability") rather
than a public issue. Include steps to reproduce and the commit you tested.

## What is protected

| Threat | Protection |
| --- | --- |
| Static host, Nostr relays, STUN servers reading messages | All messages are AES-256-GCM encrypted with a key that only exists in invite links and on members' devices. Signalling uses an independent password. Optional mailboxes hold encrypted packets and Blossom stores ciphertext. |
| Someone without the link joining | They can't decrypt the encrypted signalling, so they can't connect, and they couldn't read or forge events anyway. |
| A member impersonating another member | Every event is signed with the sender's Ed25519 key, and the signature is checked after decryption. Display names are not identity: compare **safety codes** (chat details) to verify a person. The UI flags two members with the same name. |
| Tampering or replay in transit | AEAD plus content-addressed IDs. Duplicates are ignored. A second event with the same `(sender, seq)` is rejected (equivocation). Events dated over an hour in the future, or whose logical clock leaps more than 2^40 past the receiver's, are rejected. |
| Malicious peers sending junk | Strict schema validation with size limits on every frame and event, bounded batch sizes and per-room storage caps. Message text is rendered as text (React), links only for `http(s)`, with a strict Content Security Policy and no inline scripts. |
| Invite secret leaking via the server or history | The secret is in the URL fragment (never sent to servers), removed from the address bar and history after import, and not logged. There's no analytics. |

## Known limitations (by design in v0)

- **The invite link is the membership.** Anyone who gets the link, even years later, can join and
  read the **entire history** that any member still holds, until an admin removes someone or locks the
  chat. That replaces the room's key, so links sent before it stop working.
- **Removing someone only affects what comes next.** They keep everything they already have, and anyone
  still in the chat can pass on messages or a new link. A modified app can ignore being removed, but it
  has no key for anything written afterwards. Until a member's phone has heard of the change, it still
  writes under the old key, which the removed person can read. In an unlocked chat they can come back if
  someone gives them a new link. Lock the chat to prevent that.
- **A lock is enforced by members' apps.** While locked, only people an admin let in can write. Someone in
  the chat could still leak its key, and whoever got it could read along unseen.
- **Admins are trusted.** Any admin can remove or add others, except the person who made the chat, though an admin
  with a modified app could still give that person a key that doesn't work. Someone
  who stops being an admin could, with a modified app, backdate an admin change to when they still were.
- **Chats made before there were admins** treat the author of the earliest message each device holds as the
  creator, and settle that the first time the updated app opens them.
- **No forward secrecy or post-compromise security.** One static key per room. If a member's device
  or the link is compromised, all past and future messages in that room are exposed. A
  Signal/MLS-style ratchet is on the roadmap.
- **Compromised devices.** Messages and keys are stored unencrypted in the browser's IndexedDB
  (protected only by the OS and browser profile). Malware or anyone with access to the unlocked
  browser profile can read them. A malicious browser extension can read everything.
- **Metadata.** Members see each other's IP addresses (inherent to WebRTC without TURN). Relays see
  which IP addresses look for the same hashed room topic and when. The room ID is visible to peers.
  Message sizes and timing are visible on the network.
- **Imported WhatsApp chats aren't verified.** An export is plain text anyone could have edited, and it is stored
  unencrypted on the device like everything else. On Android, a file shared to Sotto is posted to the app's own address
  and caught by its service worker. If that worker is missing, for example after clearing site data without opening the
  app again, the file would go to the static host instead. Any website can also open the import screen with a file of its
  own, so nothing is saved until the person confirms.
- **Disappearing messages are best effort.** Expiry is enforced by honest clients only. A modified
  client, a screenshot or a backup can keep anything.
- **Same identity on two devices.** Unsupported. Restoring a backup on a second device while the
  first is still active pauses the first once it reads the newer copy's signed claim from a relay. Until
  then, or without offline delivery, sequence numbers clash and the later conflicting events are rejected.
  With the first device retired, a restored identity waits for another member before sending, learns
  the sequence numbers it already used, then continues from there. If that member never received its
  latest events, those numbers can still collide. Peers' claims are unsigned and capped at a skip of
  one million, so a lying member can leave gaps but can't exhaust the numbering.
- **Supply chain.** Users run whatever JavaScript the host serves. A compromised host, CDN or npm
  dependency could ship code that leaks keys. Pin and review dependencies (see
  [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)), self-host if you can, and treat hosting credentials
  as sensitive.
- **Denial of service.** Public relays can be blocked, rate-limited or offline. A member can flood a
  room within the per-room storage cap.
- **The dev relay (`tools/dev-relay.mjs`) doesn't verify Nostr signatures.** It's for local testing
  only and must never face the internet.

## Device identities

Existing signing keys remain the primary identity keys. Safety codes continue to identify
the person. A signed capability proves a key advertised support in a particular room and
session. It cannot establish which software someone runs or whether an offline device
has downgraded. Cached proofs contain peer IDs and timestamps and are included in local
chat transfers. They convey no permission to act for another member.

Only primary credentials can start a room in this release. The room-scoped certificate
format is reserved for a later linking flow. It requires separate proof of possession
and a revocation policy before use. It never changes who authored historical events.

## Moving chats to an empty installation

The pairing code contains the receiver's public P-256 key. Its non-extractable private key
stays in IndexedDB. The browser uses ephemeral ECDH and HKDF-SHA-256 with a random 12-byte
salt to derive an AES-256-GCM file key. The salt doubles as the nonce for that single use.
The derivation and authenticated data include `sotto/device-transfer/v1`. The file starts
with the ephemeral public key and nonce. It contains the encrypted signing identity, rooms,
history, pending messages, delivery settings and unexpired private snap inbox keys.

Use only your own code and file. A substituted code could direct the transfer to another
recipient. Anyone with the public code can produce a file for that receiver. Encryption
doesn't authenticate the exporting browser. The app enforces a 30-minute import window,
which doesn't erase saved files. Choose local storage to avoid a cloud-synced downloads folder.

The old browser remains paused with its data on disk, including keys and content that would
ordinarily expire while running. The two stores can't observe each other's state. Cancelling
after import, or importing a saved file after cancellation, risks two active senders with
the same identity and conflicting sequence numbers. Delete transfer files after use.

## Snaps and game threads

All members can see game discussions, guesses, shared stories and room snaps. Card hands are hidden
in the UI and recoverable from game history. Individual snaps have additional recipient encryption
for the caption and media. All peers still see routing, format, timing, size and reaction metadata.

**Forward secrecy for direct snaps (format 3).** Each payload uses a fresh ephemeral key. Inbox keys
are random, rotate daily, are deleted after eight days and aren't in identity backups. A later device
or backup compromise can't open direct snaps whose inbox keys are already deleted, including copies
kept by relays. Within the eight-day window, a compromised device can still open what it holds. Deletion
from IndexedDB is best effort: the browser may leave old data on disk. Legacy format 2 snaps, from
before this change, have no forward secrecy. Reading these uses the original public inbox
announcement. New direct snaps never fall back to legacy encryption. The sender requires enough
estimated key lifetime to cover the viewing window plus clock skew. Device resets or clearing
local history can still remove keys early. Old private Keep snaps cannot be recovered after
the required rotating keys are deleted.

**Openings.** Room snap openings are public to the room. Direct snap openings go in a receipt only the
sender can decrypt. Other members learn that the recipient sent a private receipt, and when, but not
for which snap. With only one recent direct snap between two people, timing may give it away.

One-opening and ten-second modes are best effort. A signed receipt is stored before display.
After opening, the opener's device deletes its copy of the media, and for direct snaps so does the
sender's. Other members, the sender of a room snap and relays keep encrypted copies until expiry.
A modified client, cleared history, alternate device identity or screen recording can defeat these
limits. **Browsers can't detect or block screenshots or screen recording**, and the app says so
before a one-time snap is opened. Camera and microphone access is requested only on recording actions.
Deployment headers allow self-origin capture and restrict audio and video playback to local blob URLs.

## Cryptographic choices

| Purpose | Algorithm | Implementation |
| --- | --- | --- |
| Signatures | Ed25519 | `@noble/curves` (widely used pure JS, the same on every browser) |
| Message encryption | AES-256-GCM, 96-bit random nonce | WebCrypto |
| Key derivation | HKDF-SHA256 with domain-separated labels | WebCrypto |
| Direct snaps and private receipts | X25519 (ephemeral × rotating inbox) + HKDF-SHA256 + AES-256-GCM | `@noble/curves`, WebCrypto |
| New room keys and direct invitations | X25519 (ephemeral × identity key converted from Ed25519) + HKDF-SHA256 + AES-256-GCM. Not forward secret, so people can open them after weeks away | `@noble/curves`, WebCrypto |
| Hashing / IDs | SHA-256 | WebCrypto |
| Randomness | `crypto.getRandomValues` | browser CSPRNG |
| Signalling encryption | AES-GCM, PBKDF2-SHA256 (600k iterations) from our derived password | Trystero |

Random 96-bit nonces under one key are safe up to roughly 2^32 messages per room, far above v0's
storage bound.

## Review policy

Changes under `src/crypto`, `src/protocol`, `src/messaging`, `src/network`, the CSP or headers need
review by someone other than the author (`.github/CODEOWNERS`; enable "Require review from Code Owners"
in branch protection). AI-generated changes to these areas need the same human review.


## Offline delivery

It is on by default when a deployment configures relays, and can be turned off per browser or per room.
That choice covers your own events only. Other members' settings decide storage for their own
outgoing activity, including replies and receipts. A stable opaque topic links packets for one room.
Every configured relay receives a copy, so each added relay is one more operator who sees this.
Nostr operators see client IPs, packet sizes, times and requested expirations. Blossom sees IPs,
ciphertext sizes, hashes and access patterns. Operators can correlate uploads with downloads.
The builds use explicit provider origins. No URL supplied by a peer or upload response is followed.

Anyone with an invite and access to retained relay packets can recover room file keys, including
after nominal expiry. Direct media still uses recipient encryption inside the file. There is no
forward secrecy or guaranteed deletion. Clients discard expired packets. The sender stores a
per-file authorization seed for best-effort deletion after expiry and retries for up to seven more
days while active. Closing the app delays cleanup. Disabling, deleting local data or changing
providers can prevent it. Interrupted sends can leave extra encrypted copies. Each file goes to every
configured media server.

A relay can withhold traffic, lie about acceptance, flood subscriptions or return stale packets.
Only verified inner events enter room history. A relay acknowledgement remains distinct from
delivery. The loopback fixtures are disposable development tools. Never expose them publicly.

## Notifications

Off until each person turns them on. The browser creates a subscription, and Sotto shares its address
and a signing key made for it with members of each room, signed and encrypted through the relays. Senders
encrypt notifications in their own browser. The push service (Apple, Google, Mozilla or Microsoft) and
the forwarder see the subscription address, client or forwarder IP, size and time, never the content.
The message inside is still sealed with the room key and signed, and the service worker checks both
before showing it. Its sender name and room title come from the sender's app, like a display name.

Message text appears on the lock screen unless the phone is set to hide it. Members, including someone
who has left or was removed, can keep sending notifications to an address they hold. Those that don't match
a chat on the device, or whose author isn't known to be in it, show only "New activity". Turning notifications off ends the address. A member of two of
your rooms can already recognise your key, and the shared address links them too.

The forwarder accepts requests only from the app's origin and only for fixed push hosts. The origin
check stops other websites, not scripts. It has no credentials to steal.

## iPhone Home Screen icon

On iPhone, the Home Screen icon's address contains the identity key and chat keys, because iOS offers no
other way to pass them to the app. They come after the `#`, so they are never sent to the host. They stay in
the icon and, briefly, in the page's manifest link. Anyone who can read the phone's Home Screen data (for
example from an unencrypted backup) could act as that person and read their chats. This is comparable to
the browser's own storage, which holds the same keys. It has not had an independent security review.
