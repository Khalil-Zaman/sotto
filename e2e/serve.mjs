#!/usr/bin/env node
/**
 * Test server: local Nostr relay + a production build served statically, with
 * STUN disabled (browsers on one machine connect over host candidates). This
 * is the same static output as a real deploy, pointed at a local relay.
 */
import { execSync, spawn } from 'node:child_process'
import { startBlossom } from '../tools/dev-blossom.mjs'
import { startPush } from '../tools/dev-push.mjs'
import { startRelay } from '../tools/dev-relay.mjs'

const relayPort = Number(process.env.E2E_RELAY_PORT ?? 7791)
const webPort = Number(process.env.E2E_WEB_PORT ?? 4180)
const relay = await startRelay({ port: relayPort })
// A second mailbox relay with a tiny page size, as some public relays have.
const second = await startRelay({ port: 0, maxLimit: 5 })
// The first media server is always down, so every photo proves the fallback.
const media = 'http://127.0.0.1:9,' + await startBlossom()
const push = await startPush({ origin: `http://127.0.0.1:${webPort}`, port: relayPort + 1000 })
const env = {
  ...process.env,
  VITE_MAILBOX_RELAY: relay.url + ',' + second.url, VITE_BLOSSOM_ORIGIN: media, VITE_PUSH_ORIGIN: push,
  VITE_NOSTR_RELAYS: relay.url,
  VITE_NOSTR_REDUNDANCY: '1',
  VITE_STUN_URLS: '',
}
execSync('node node_modules/vite/bin/vite.js build --outDir dist-e2e --emptyOutDir', { stdio: 'inherit', env })
const preview = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist-e2e', '--port', String(webPort), '--strictPort', '--host', '127.0.0.1'], {
  stdio: 'inherit',
  env,
})
const stop = async () => {
  preview.kill()
  await relay.close()
  await second.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
