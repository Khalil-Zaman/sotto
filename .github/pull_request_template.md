## What changed and why

## How it was tested
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run e2e`
- [ ] Manually on a real device (say which)

## Security checklist (required if this touches crypto/, protocol/, messaging/, network/ or headers)
- [ ] No new data leaves the device unencrypted
- [ ] All new inbound fields are validated in `protocol/schema.ts`
- [ ] No new third-party network endpoints (or they are listed in docs/DEPENDENCIES.md)
- [ ] Wire format change? Protocol version bumped and documented in ARCHITECTURE.md
- [ ] Reviewed by someone other than the author
