#!/usr/bin/env node
/**
 * One command for fully offline local development: starts the dev relay and
 * Vite configured to use it (no public relays, no STUN).
 *
 *   npm run dev:local
 */
import { spawn } from 'node:child_process'
import { startBlossom } from '../tools/dev-blossom.mjs'
import { startRelay } from './dev-relay.mjs'

const relay = await startRelay({ port: Number(process.env.RELAY_PORT ?? 7777) })
console.log(`dev relay: ${relay.url}`)

const vite = spawn('node', ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, VITE_MAILBOX_RELAY: relay.url, VITE_BLOSSOM_ORIGIN: await startBlossom(),
  VITE_NOSTR_RELAYS: relay.url, VITE_NOSTR_REDUNDANCY: '1', VITE_STUN_URLS: '' },
})
const stop = async () => {
  vite.kill()
  await relay.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
vite.on('exit', stop)
