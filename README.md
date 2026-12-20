# Sotto

*From* sotto voce, *Italian for "in a low voice": words meant only for the people beside you.*

**Instant private rooms for small groups.** Share a link for a weekend trip, an event, a meetup or a
quick collaboration. Chat and play without exchanging phone numbers or email addresses. No account needed.

For a short-lived conversation, delete your local copy when you're done. Rooms don't expire automatically.
Other members keep their copies, and anyone with the link can join and sync the available history.

### Play together

Open **Games** in a room. For **3–5 players**, start a card table. Friends tap the invitation in
chat and choose **Join table**. When everyone is seated, the host taps **Deal cards**.

| Game | How to play |
| --- | --- |
| Shithead | Play equal or higher cards, then clear your face-up and blind cards. Twos reset and tens burn. With two players left every third pickup burns the pile to keep play moving. |
| Presidents | Beat the previous set with the same number of higher cards or pass until the pile clears. First out becomes President. Each round starts fresh. |
| Crazy Eights | Match the rank or suit, or play an eight and choose a new suit. Empty your hand first. |

Open **House rules** at the table for the details. Other room members can watch.
Hands are hidden in the interface. **Only play with people you trust.** Anyone with the room history
can reconstruct the shuffle and see every hand. If a player leaves, their turn waits for them to return.
Start another table to play with a different group.

For **two players**, choose **Noughts and Crosses** or **Four in a Row**. Make the first move.
The first other person to play takes the second seat. Everyone else can watch. Tap a game message to
reopen the board or choose **Games** to resume a recent round. Moves travel like encrypted messages,
so both players need to sync to see each other's turns. If moves conflict, the first valid reply in
the shared chat order wins once devices sync.

**Try it:** https://khalil-zaman.github.io/sotto/ (experimental; see the limitations below)

Sotto v0 is an open-source proof of concept. It shows that a usable messaging app can work with zero
project-owned backend infrastructure and zero recurring cost:

- **Static files only.** The whole app is HTML, CSS and JavaScript on any free static host.
- **Peer-to-peer.** Messages travel directly between browsers over WebRTC DataChannels.
- **End-to-end encrypted and signed.** AES-256-GCM per room, Ed25519 signatures per sender.
- **Store-and-forward.** If Alice sends while Bob is offline, Charlie's device keeps the encrypted
  message and hands it to Bob later, even after Alice has gone.
- **Local-first.** History lives in each browser's IndexedDB. Nothing is kept in the cloud.
- **Installable PWA** with an offline app shell, light and dark themes, phone and desktop layouts.

> **Status: experimental.** Not independently security reviewed. Don't rely on it where your safety
> depends on secrecy. Read [SECURITY.md](SECURITY.md) for exactly what it does and does not protect.

| Chat (light) | Chat (dark) | Chats | Details |
| --- | --- | --- | --- |
| ![](docs/screenshots/chat-light.png) | ![](docs/screenshots/chat-dark.png) | ![](docs/screenshots/list-light.png) | ![](docs/screenshots/details-light.png) |

## How it works in one paragraph

Creating a chat generates a random 32-byte secret, which goes in the invite link after the `#`
(`https://host/#join=<secret>`). Browsers never send that part of a URL to any server. From the secret,
each device derives the room ID, the message encryption key and a separate password for signalling.
To find each other, devices post encrypted connection offers through public
[Nostr](https://nostr.com) relays via [Trystero](https://github.com/dmotz/trystero). The relays can't
read the offers and never see a message. Once connected, devices talk directly and swap summaries of
which messages each holds, so anything missing flows across. See [ARCHITECTURE.md](ARCHITECTURE.md).

## The one big limitation

**A message only moves when two devices that need to exchange it are online at the same time.** Phones
close background connections within seconds, so in practice that means the app is open on both. If
everyone who has a message is offline, it waits, and the app shows it as waiting rather than delivered.
There are no push notifications in v0. The architecture leaves room for optional community mailboxes
later (see [ROADMAP.md](ROADMAP.md)).

## Run it locally

Requires Node.js 22+.

```sh
npm install
npm run dev:local     # local relay + app, no internet needed: http://127.0.0.1:5173
```

Open the URL in two different browser profiles, or one normal window and one private window: each
profile is a separate person. Create a chat in one, copy the invite link, open it in the other.

To use the real public Nostr relays instead of the local one:

```sh
npm run dev           # http://localhost:5173
```

### Testing store-and-forward by hand

1. Open three separate profiles (A, B, C). In A, create a chat and open the invite in B and C.
2. Close B's tab. In A, send "hello". C receives it.
3. Close A's tab. Now only C has the message.
4. Reopen the app in B and open the chat. "hello" arrives from C.
5. Reopen A later: the tick turns to "delivered" once B's signed receipt reaches it, via C if needed.

Only one tab per browser profile runs the app at a time (it would otherwise race on message
numbering). A second tab offers "Use here instead".

## Tests

```sh
npm run typecheck     # TypeScript strict mode
npm test              # unit + multi-peer integration tests (Vitest, in-memory network)
npm run e2e           # real Chromium browsers, real WebRTC, local relay (Playwright)
npm run bench         # group-size benchmark: 2, 5, 10 and 20 peers
```

[docs/TESTING.md](docs/TESTING.md) lists what each test proves and, just as important, what has **not**
been verified yet (real phones, real NATs, public relays).

## Deploy for free

`npm run build` produces a static site in `dist/`. Any static host works, with no server configuration
needed (routing uses the URL fragment).

- **Cloudflare Pages / Netlify:** build command `npm run build`, output directory `dist`.
  `public/_headers` adds security headers.
- **Vercel:** import the repo. `vercel.json` sets the build and headers.
- **GitHub Pages:** Settings → Pages → Source: GitHub Actions. Every push to `main` then deploys
  (or run "Deploy to GitHub Pages" from the Actions tab).

Optional build settings (custom relays, STUN, TURN, base path) are in [.env.example](.env.example).

## Operating costs

| Item | Who runs it | Cost to this project |
| --- | --- | --- |
| Static hosting (Cloudflare Pages, Netlify, Vercel or GitHub Pages free tier) | the host | $0 |
| Nostr relays for signalling (about 30 public relays, 5 used at a time) | volunteers and companies | $0 |
| STUN servers (Google, Cloudflare) | those companies | $0 |
| Message storage and delivery | the users' own devices | $0 |
| TURN relay for strict networks | not used in v0 | $0 (a small TURN server is about $5 to $10 a month if added later) |

The free hosting tiers' bandwidth limits are far above what serving a ~600 KB app needs. The real costs
fall on users: battery, data and storage while the app is open, plus relaying other members' messages.

## Project docs

- [ARCHITECTURE.md](ARCHITECTURE.md): modules, wire protocol, sync algorithm
- [SECURITY.md](SECURITY.md): threat model, limitations, how to report issues
- [docs/TESTING.md](docs/TESTING.md): verification matrix
- [docs/BENCHMARKS.md](docs/BENCHMARKS.md): group-size results
- [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md): every external package and service
- [docs/PLATFORMS.md](docs/PLATFORMS.md): browser and OS behaviour
- [ROADMAP.md](ROADMAP.md): what's next, in priority order
- [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md): for human and AI contributors

## License

[MIT](LICENSE)
