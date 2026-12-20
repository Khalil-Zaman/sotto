# External dependency inventory

## Runtime services (third-party, free, replaceable)

| Service | Used for | Sees | Replace with |
| --- | --- | --- | --- |
| Public Nostr relays (Trystero 0.27.0 default list, 30 relays, 5 used at a time) | WebRTC signalling only: encrypted offers and answers | your IP, a hashed room topic, timing, encrypted signalling blobs | `VITE_NOSTR_RELAYS` (your own relay), or another Trystero strategy via `TransportFactory` |
| STUN: `stun.l.google.com:19302`, `stun.cloudflare.com:3478` | discovering your public address for NAT traversal | your IP | `VITE_STUN_URLS` |
| Static host (Cloudflare Pages, Netlify, Vercel or GitHub Pages) | serving the app files | your IP, that you loaded the app; **never** the `#` fragment | any static host |
| TURN | not used in v0 | n/a | `VITE_TURN_URLS` / `_USERNAME` / `_CREDENTIAL` |

No analytics, fonts, CDNs, error trackers or other calls. The CSP `connect-src` allows only the app's
origin and `wss:` (or exactly the configured relays at build time).

## npm runtime dependencies (shipped to users)

| Package | Version | Why | Notes |
| --- | --- | --- | --- |
| `trystero` (+ `@trystero-p2p/core`, `@trystero-p2p/nostr`, `@noble/secp256k1`) | 0.27.0, pinned exactly | relay discovery, encrypted signalling, WebRTC setup, chunking | biggest trust dependency after the browser; review diffs before upgrading |
| `@noble/curves` | ^2.5 | Ed25519 signatures, X25519 for direct snaps and Schnorr for Nostr and Blossom | browser bundle |
| `@noble/hashes` | ^2.5 | synchronous SHA-256 for the card deck seed (already a dependency of `@noble/curves`) | browser bundle |
| `chess.js` | 1.4.0, pinned exactly | legal chess moves and end conditions | local browser module, BSD-2-Clause, notice in `public/chess-js-LICENSE.txt` |
| `idb` | ^8 | small promise wrapper around IndexedDB | |
| `react`, `react-dom` | ^19 | UI | |

`npm audit --omit=dev`: **0 vulnerabilities** (2026-12-19).

## npm development dependencies (not shipped)

Vite, `@vitejs/plugin-react`, Tailwind CSS 4, `vite-plugin-pwa` (Workbox), TypeScript, Vitest,
`fake-indexeddb`, Playwright (pinned to 1.63.0 to match its browsers), `ws` (local relay).

`npm audit` (all deps): 4 moderate advisories, all from `minimatch` inside `workbox-build`, which only
runs at build time and never ships to users. The available fix is a major downgrade of
`vite-plugin-pwa`. Re-check when upstream updates.

## Bundle

The main script is about 492 KB (164 KB gzipped), with separate chat, games and snaps chunks.
The service worker precaches about 619 KB. Most
of the JS is React and Trystero's crypto and WebRTC code.
