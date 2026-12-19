# Contributing

Thanks for helping. Sotto is small on purpose: please keep changes focused.

## Setup

```sh
npm install
npm run dev:local      # local relay + app, fully offline
npm test               # unit + simulated multi-peer
npm run e2e            # real browsers (first run: npx playwright install chromium)
```

## Ground rules

- **Every change keeps `npm run typecheck`, `npm test` and `npm run e2e` green.** Add tests with the
  change. Protocol changes need simulated multi-peer tests in `messaging/engine.test.ts`.
- **Respect module boundaries** (ARCHITECTURE.md): `messaging/` must not import React or Trystero;
  `ui/` must not contain protocol logic; all inbound data goes through `protocol/schema.ts`.
- **No new network endpoints, trackers or remote assets.** If a feature truly needs one, it must be
  optional, documented in docs/DEPENDENCIES.md and allowed by the CSP.
- **No new runtime dependency** without a short justification in the PR. Prefer platform APIs.
- **Security-sensitive paths** (`src/crypto`, `src/protocol`, `src/messaging`, `src/network`, CSP and
  headers) need review from someone other than the author. See SECURITY.md.
- **Be honest in docs and UI.** Never show a message as delivered without a receipt, never describe
  a feature as more private than it is, and never mark a test as passed unless it ran.

## Pull requests

Fill in the PR template. Small, reviewable PRs are merged faster. Describe how you tested, including
real devices if you used any.
