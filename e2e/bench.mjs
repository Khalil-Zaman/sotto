#!/usr/bin/env node
/**
 * Group-size benchmark: N isolated browser contexts on one machine join one
 * room via an invite link (local relay, no STUN). Measures
 *   mesh:   time from opening the invite until every peer sees all others online
 *   fanout: time from one peer pressing Send until every other peer renders it
 * One machine shares CPU between all N browsers, so treat results as an upper
 * bound for the protocol, not a prediction of real phones on real networks.
 *
 *   npm run bench -- 2 5 10 20
 */
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'

const sizes = process.argv.slice(2).map(Number).filter(Boolean)
const SIZES = sizes.length ? sizes : [2, 5, 10, 20]
const port = 4185
const server = spawn('node', ['e2e/serve.mjs'], {
  env: { ...process.env, E2E_WEB_PORT: String(port), E2E_RELAY_PORT: '7795' },
  stdio: 'ignore',
})
const base = `http://127.0.0.1:${port}/`
for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(base)).ok) break
  } catch {}
  await new Promise((r) => setTimeout(r, 500))
}

const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })
const results = []
try {
  for (const n of SIZES) {
    const pages = []
    for (let i = 0; i < n; i++) {
      const ctx = await browser.newContext({ viewport: { width: 400, height: 700 } })
      const page = await ctx.newPage()
      await page.goto(base)
      pages.push(page)
    }
    const host = pages[0]
    await host.getByRole('button', { name: /Start a room/ }).click()
    await host.getByRole('button', { name: 'Create and get invite link' }).click()
    const link = (await host.getByTestId('invite-link').textContent()).trim()
    await host.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    const hash = link.slice(link.indexOf('#'))

    const t0 = Date.now()
    await Promise.all(pages.slice(1).map((p) => p.goto(base + hash)))
    const onlineCount = (p) =>
      p.evaluate(() => {
        const s = Object.values(window.__sotto.status())[0]
        return s ? s.online.length : 0
      })
    let meshMs = null
    while (Date.now() - t0 < 120_000) {
      const counts = await Promise.all(pages.map(onlineCount))
      if (counts.every((c) => c >= n - 1)) {
        meshMs = Date.now() - t0
        break
      }
      await new Promise((r) => setTimeout(r, 100))
    }

    const text = `bench ${n} ${Date.now()}`
    const t1 = Date.now()
    await host.getByRole('textbox', { name: 'Message' }).fill(text)
    await host.getByRole('button', { name: 'Send', exact: true }).click()
    await Promise.all(
      pages.slice(1).map((p) => p.getByTestId('message-text').filter({ hasText: text }).waitFor({ timeout: 60_000 }))
    )
    const fanoutMs = Date.now() - t1
    results.push({ peers: n, meshMs, fanoutMs })
    console.log(`peers=${n}  full mesh: ${meshMs === null ? 'not reached in 120s' : meshMs + ' ms'}  message to all: ${fanoutMs} ms`)
    await Promise.all(pages.map((p) => p.context().close()))
  }
} finally {
  await browser.close()
  server.kill()
}
console.log(JSON.stringify(results))
process.exit(0)
