# Instructions for AI coding agents

Read ARCHITECTURE.md and SECURITY.md before changing code. These rules are mandatory.

## Before you finish any task

Run all three and include the results in your summary. Report failures honestly: never claim a test
passed that you didn't run.

```sh
npm run typecheck && npm test && npm run e2e
```

## Boundaries

- `src/messaging/` is the core. It depends only on `crypto/`, `protocol/`, `storage/types` and
  `network/transport`. Never import React, Trystero or browser globals beyond WebCrypto into it.
- All data from peers is untrusted. New fields must be validated in `src/protocol/schema.ts` with size
  limits before any other code reads them.
- Don't change the wire format (envelope, frames, signed bytes, key derivation labels) without bumping
  `PROTOCOL_VERSION`, updating ARCHITECTURE.md and adding tests that old and new peers behave safely.
- Don't weaken: the CSP, the "persist before send" rule, delivery-state evidence (view.ts), signature
  checks, the single-tab lock, or removal of the invite secret from history.
- `push-forwarder/` is the only server code. It must stay stateless, keyless and limited to push hosts.
- Don't add other servers, analytics, remote fonts or scripts, or new third-party endpoints.
- Don't replace real networking with mocks in the app. Mocks belong in tests only (`network/memory.ts`).

## Testing conventions

- Protocol behaviour: simulate devices with `MemoryHub` + `MemoryStore` (see `src/test/helpers.ts`).
- UI flows: Playwright in `e2e/`, one isolated browser context per person.
- Keep tests deterministic: inject `now`/`random`, and wait for conditions with `until()`, not fixed
  sleeps.

## Changes that need human security review

Anything under `src/crypto`, `src/protocol`, `src/messaging`, `src/network`, `vite.config.ts` (CSP),
`public/_headers` or `vercel.json`. Say so explicitly in the PR description.
