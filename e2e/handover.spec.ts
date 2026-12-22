import { expect, test, type Browser, type Page } from '@playwright/test'
import { createChat, messages, openInvite, person, send, setName } from './helpers'

const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'

test('adding to the iPhone Home Screen keeps the name and chats, and the browser steps aside', async ({ browser }) => {
  const alice = await person(browser, 'Alice', { offline: true })
  const link = await createChat(alice.page, 'Family')
  await send(alice.page, 'Hello from Alice')
  await expect(alice.page.locator('[data-state="queued"]')).toHaveCount(1)
  await alice.page.goto('about:blank') // nobody else is online from here on

  const safari = await browser.newContext({ userAgent: iPhone })
  const bob = { name: 'Bob', context: safari, page: await safari.newPage() }
  await bob.page.goto('./')
  await expect(bob.page.locator('link[rel=manifest]')).toHaveCount(0) // iOS would keep a plain one
  await setName(bob.page, 'Bob')
  await openInvite(bob, link)
  await expect(messages(bob.page)).toHaveText(['Hello from Alice'])
  await send(bob.page, 'Hello from Safari')
  await expect(bob.page.locator('[data-state="queued"]')).toHaveCount(1)
  // What iOS reads when someone taps Add to Home Screen.
  const start = async () => bob.page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel=manifest]')?.href ?? ''
    return href.startsWith('data:') ? (JSON.parse(decodeURIComponent(href.slice(href.indexOf(',') + 1))) as { start_url: string }).start_url : ''
  })
  await expect.poll(start).toContain('#move=')
  const icon = await start()
  // Like the real thing, all in one visit: a rename and a message after iOS has read the address.
  await bob.page.goto('./#/')
  await setName(bob.page, 'Bobby')
  await bob.page.getByRole('button', { name: /Family/ }).click()
  await send(bob.page, 'Renamed myself')
  await expect(bob.page.locator('[data-state="queued"]')).toHaveCount(2)
  expect(await start()).toBe(icon)

  // In a browser the same address does nothing, so a link can't plant an identity.
  const stranger = await browser.newContext()
  const other = await stranger.newPage()
  await other.goto(icon)
  await expect(other.getByRole('button', { name: 'Start a room' })).toBeVisible()
  expect(other.url()).not.toContain('move')
  await stranger.close()

  const home = await browser.newContext({ userAgent: iPhone })
  await home.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  const app = await home.newPage()
  await app.goto(icon)
  expect(app.url()).not.toContain('move')
  await app.getByRole('button', { name: /Family/ }).click()
  await expect(messages(app)).toHaveText(['Hello from Alice', 'Hello from Safari', 'Renamed myself'])
  await send(app, 'Hello from the app')
  await expect(app.locator('[data-state="queued"], [data-state="sent"]')).toHaveCount(3)

  await alice.page.goto('./')
  await alice.page.getByRole('button', { name: /Family/ }).click()
  await expect(messages(alice.page)).toHaveText(['Hello from Alice', 'Hello from Safari', 'Renamed myself', 'Hello from the app'])
  await alice.page.getByRole('button', { name: 'Chat details' }).click()
  await expect(alice.page.getByText('Members · 2')).toBeVisible()
  await expect(alice.page.getByText('Bobby').first()).toBeVisible()

  // Opening the icon again changes nothing. The old browser tab gives way.
  await app.goto('about:blank')
  await app.goto(icon)
  await expect(app.getByRole('button', { name: /Family/ })).toBeVisible()
  await bob.page.reload()
  await expect(bob.page.getByText('Sotto is on your Home Screen')).toBeVisible()
  await bob.page.goto('./')
  await expect(bob.page.getByText('Sotto is on your Home Screen')).toBeVisible()
  await bob.page.getByRole('button', { name: 'Use it here instead' }).click()
  await bob.page.getByRole('button', { name: /Family/ }).click()
  await expect(messages(bob.page)).toHaveText(['Hello from Alice', 'Hello from Safari', 'Renamed myself', 'Hello from the app'])
  await send(bob.page, 'Back in Safari')
  await expect(bob.page.locator('[data-state="queued"], [data-state="sent"], [data-state="delivered"], [data-state="read"]')).toHaveCount(4)
  await expect.poll(() => app.evaluate(() => { dispatchEvent(new Event('online')); return document.body.innerText }), { timeout: 30_000 }).toContain('using Sotto somewhere else')
  for (const c of [alice.context, safari, home]) await c.close()
})

test('a second chat on iPhone refreshes the icon address and still shows its invite', async ({ browser }) => {
  const context = await browser.newContext({ userAgent: iPhone })
  const page = await context.newPage()
  await page.goto('./')
  await setName(page, 'Zara')
  const rooms = () => page.evaluate(() => {
    const href = document.querySelector<HTMLLinkElement>('link[rel=manifest]')?.href ?? ''
    const raw = (/%23move%3D([\w-]+)/.exec(href) ?? [])[1]
    return raw ? (JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))) as { rooms: unknown[] }).rooms.length : 0
  })
  await createChat(page, 'One')
  await expect.poll(rooms).toBe(1)
  await page.goto('./#/')
  await createChat(page, 'Two') // reads the invite link from the sheet
  await expect.poll(rooms).toBe(2)
  await context.close()
})

test('an invite can be pasted instead of tapped', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const link = await createChat(alice.page, 'Family')
  await bob.page.getByRole('button', { name: 'Start a room' }).click()
  const field = bob.page.getByLabel('Or paste an invite link')
  await field.fill('https://example.org/')
  await bob.page.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(bob.page.getByRole('alert')).toBeVisible()
  await field.fill('Join us: ' + link)
  await bob.page.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(bob.page.getByTestId('chat-title')).toHaveText('Family')
  await Promise.all([alice, bob].map(p => p.context.close()))
})

const iconOf = (page: Page) => page.evaluate(() => {
  const href = document.querySelector<HTMLLinkElement>('link[rel=manifest]')?.href ?? ''
  return href.startsWith('data:') ? (JSON.parse(decodeURIComponent(href.slice(href.indexOf(',') + 1))) as { start_url: string }).start_url : ''
})
const homeScreen = async (browser: Browser, userAgent?: string) => {
  const context = await browser.newContext(userAgent ? { userAgent } : {})
  await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  return context
}

test('a link cannot plant an identity in an installed Android or desktop app', async ({ browser }) => {
  const evil = await browser.newContext({ userAgent: iPhone })
  const page = await evil.newPage()
  await page.goto('./')
  await setName(page, 'Zara')
  await createChat(page, 'Trap')
  await expect.poll(() => iconOf(page)).toContain('#move=')
  const android = await homeScreen(browser)
  const victim = await android.newPage()
  await victim.goto(await iconOf(page))
  await expect(victim.getByRole('button', { name: 'Start a room' })).toBeVisible()
  await expect(victim.getByText('Trap')).toHaveCount(0)
  await Promise.all([evil, android].map(c => c.close()))
})

test('a message sent while relays are slow stays in the box until it is saved', async ({ browser }) => {
  const context = await browser.newContext({ userAgent: iPhone })
  const page = await context.newPage()
  await page.goto('./')
  await setName(page, 'Zara')
  await createChat(page, 'Family')
  await send(page, 'first')
  await expect(page.locator('[data-state="queued"]')).toHaveCount(1)
  await page.routeWebSocket(/.*/, () => {}) // connects, never answers
  await page.reload()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('Important')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.waitForTimeout(500)
  await expect(box).toHaveValue('Important')
  await page.reload()
  await expect(box).toHaveValue('Important')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(messages(page)).toHaveText(['first', 'Important'])
  await expect(box).toHaveValue('')
  await context.close()
})

test('a chat the browser joined after the icon was made keeps its numbering in the app, and every paused chat stops', async ({ browser }) => {
  const alice = await person(browser, 'Alice', { offline: true })
  const link = await createChat(alice.page, 'Later')
  await alice.page.goto('about:blank')
  const safari = await browser.newContext({ userAgent: iPhone })
  const bob = { name: 'Bob', context: safari, page: await safari.newPage() }
  await bob.page.goto('./')
  await setName(bob.page, 'Bob')
  for (let i = 0; i < 6; i++) {
    await bob.page.goto('./#/')
    await createChat(bob.page, 'Room ' + i)
  }
  await expect.poll(() => iconOf(bob.page)).toContain('#move=')
  await bob.page.goto('./#/')
  await bob.page.reload()
  await expect.poll(() => iconOf(bob.page)).toContain('#move=')
  const icon = await iconOf(bob.page)
  await openInvite(bob, link)
  await send(bob.page, 'one')
  await expect(bob.page.locator('[data-state="queued"]')).toHaveCount(1)

  const home = await homeScreen(browser, iPhone)
  const app = await home.newPage()
  await app.goto(icon)
  await expect(app.getByRole('button', { name: /Room 5/ })).toBeVisible()
  await app.getByRole('button', { name: 'New room' }).click()
  await app.getByLabel('Or paste an invite link').fill(link)
  await app.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(messages(app)).toHaveText(['one'])
  await send(app, 'two')
  await expect(app.locator('[data-state="queued"], [data-state="sent"]')).toHaveCount(2)
  await alice.page.goto('./')
  await alice.page.getByRole('button', { name: /Later/ }).click()
  await expect(messages(alice.page)).toHaveText(['one', 'two'])

  await bob.page.goto('./')
  await expect(bob.page.getByText('Sotto is on your Home Screen')).toBeVisible()
  await bob.page.waitForTimeout(3000)
  const joined = await bob.page.evaluate(() => Object.values((window as unknown as { __sotto: { status(): Record<string, { joined: boolean }> } }).__sotto.status()).filter(s => s.joined).length)
  expect(joined).toBe(0)
  await Promise.all([alice.context, safari, home].map(c => c.close()))
})
