import { expect, test } from '@playwright/test'
import { createChat, messages, openChat, openInvite, person, send } from './helpers'

test('two people: invite link, real-time chat, receipts, reactions, replies', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')

  const link = await createChat(alice.page)
  expect(link).toMatch(/#join=[A-Za-z0-9_-]{43}/)

  await openInvite(bob, link)
  // the secret is removed from the address bar and history after import
  expect(bob.page.url()).not.toContain('join=')

  await expect(alice.page.getByTestId('chat-status')).toHaveText('online')
  await expect(bob.page.getByTestId('chat-title')).toHaveText('Alice')

  await send(alice.page, 'Hello Bob 👋')
  await expect(messages(bob.page).filter({ hasText: 'Hello Bob 👋' })).toBeVisible()
  // Bob has the chat open, so Alice sees "read"
  await expect(alice.page.locator('[data-state="read"]').last()).toBeVisible()

  // typing indicator is ephemeral
  await bob.page.getByRole('textbox', { name: 'Message' }).fill('typing...')
  await expect(alice.page.getByTestId('chat-status')).toHaveText(/typing/)
  await bob.page.getByRole('textbox', { name: 'Message' }).fill('')

  // reply with a quote
  await messages(bob.page).filter({ hasText: 'Hello Bob' }).click()
  await bob.page.getByRole('button', { name: 'Reply' }).click()
  await send(bob.page, 'Hi Alice!')
  const reply = alice.page.getByTestId('message').filter({ hasText: 'Hi Alice!' })
  await expect(reply).toContainText('Hello Bob')

  // reaction
  await messages(alice.page).filter({ hasText: 'Hi Alice!' }).click()
  await alice.page.getByRole('button', { name: 'React ❤️' }).click()
  await expect(bob.page.getByRole('button', { name: /❤️ 1/ })).toBeVisible()

  // HTML is shown as text, never rendered
  await send(alice.page, '<img src=x onerror="window.pwned=1"> <b>bold</b>')
  await expect(messages(bob.page).filter({ hasText: '<b>bold</b>' })).toBeVisible()
  expect(await bob.page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined()

  await alice.context.close()
  await bob.context.close()
})

test('three devices: store-and-forward delivery while the sender is offline', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const carol = await person(browser, 'Carol')

  const link = await createChat(alice.page, 'Trip')
  await openInvite(bob, link)
  await openInvite(carol, link)
  await expect(alice.page.getByTestId('chat-status')).toHaveText(/Bob.*Carol|Carol.*Bob/)

  // Bob goes offline (tab closed, data kept)
  await bob.page.close()
  await expect(alice.page.getByTestId('chat-status')).toHaveText('Carol online')

  await send(alice.page, 'Meet at 9 tomorrow')
  await expect(messages(carol.page).filter({ hasText: 'Meet at 9 tomorrow' })).toBeVisible()

  // Alice goes offline too: only Carol holds the message now
  await alice.page.close()

  bob.page = await bob.context.newPage()
  await openChat(bob.page, /Trip/)
  await expect(messages(bob.page).filter({ hasText: 'Meet at 9 tomorrow' })).toBeVisible()

  // and Alice later learns Bob got it (his receipt travels via Carol)
  await bob.page.waitForTimeout(2500)
  await bob.page.close()
  alice.page = await alice.context.newPage()
  await openChat(alice.page, /Trip/)
  const msg = alice.page.getByTestId('message').filter({ hasText: 'Meet at 9 tomorrow' })
  await expect(msg.locator('[data-state="read"], [data-state="delivered"]')).toBeVisible()

  for (const p of [alice, bob, carol]) await p.context.close()
})

test('offline queue survives an app restart and flushes when a peer arrives', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const link = await createChat(alice.page)

  await send(alice.page, 'sent while alone')
  await expect(alice.page.locator('[data-state="pending"]')).toBeVisible()

  // restart the app
  await alice.page.reload()
  await openChat(alice.page, /sent while alone/)
  await expect(messages(alice.page).filter({ hasText: 'sent while alone' })).toBeVisible()
  await expect(alice.page.locator('[data-state="pending"]')).toBeVisible()

  const bob = await person(browser, 'Bob')
  await openInvite(bob, link)
  await expect(messages(bob.page).filter({ hasText: 'sent while alone' })).toBeVisible()
  await expect(alice.page.locator('[data-state="pending"]')).toHaveCount(0)

  await alice.context.close()
  await bob.context.close()
})

test('history persists across reloads; damaged invite links are refused', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const link = await createChat(alice.page)
  await openInvite(bob, link)
  await send(bob.page, 'remember me')
  await expect(messages(alice.page).filter({ hasText: 'remember me' })).toBeVisible()

  await bob.page.reload()
  await openChat(bob.page, 'Alice')
  await expect(messages(bob.page).filter({ hasText: 'remember me' })).toBeVisible()

  await bob.page.goto('./#join=not-a-real-secret')
  await expect(bob.page.getByRole('status')).toContainText('incomplete or damaged')

  await alice.context.close()
  await bob.context.close()
})

test('static build ships a strict CSP and an installable manifest', async ({ page, request }) => {
  await page.goto('./')
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(csp).toContain("script-src 'self'")
  expect(csp).toContain("object-src 'none'")
  const manifest = await (await request.get('./manifest.webmanifest')).json()
  expect(manifest.display).toBe('standalone')
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']))
  const sw = await request.get('./sw.js')
  expect(sw.ok()).toBe(true)
})

test('only one tab runs the engine; a second tab can take over', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const second = await alice.context.newPage()
  await second.goto('./')
  await expect(second.getByText('Sotto is open in another tab')).toBeVisible()
  await second.getByRole('button', { name: 'Use here instead' }).click()
  await expect(second.getByRole('button', { name: 'Settings and profile' })).toBeVisible()
  await expect(alice.page.getByText('Sotto is open in another tab')).toBeVisible()
  await alice.context.close()
})

test('room games sync between people and survive a reload', async ({ browser }) => {
  const a = await person(browser, 'Alice')
  const b = await person(browser, 'Bob')
  await openInvite(b, await createChat(a.page))
  const button = (p: typeof a, name: string | RegExp) => p.page.getByRole('button', { name }).first()
  await button(a, 'Games').click()
  await a.page.getByLabel('Search games').fill('tic tac toe')
  await button(a, /Noughts and Crosses/).click()
  await button(a, /Square A1/).click()
  await messages(b.page).filter({ hasText: 'Tap to play' }).click()
  await button(b, /Square A2/).click()
  await button(a, /Square B1/).click()
  await b.page.reload()
  await expect(messages(b.page).filter({ hasText: 'X at B1' })).toHaveCount(0)
  await messages(b.page).filter({ hasText: 'Tap to play' }).click()
  await button(b, /Square B2/).click()
  await button(a, /Square C1/).click()
  await expect(b.page.getByRole('status').filter({ hasText: 'Alice won!' })).toBeVisible()
  await button(a, 'All games').click()
  await button(a, /Four in a Row/).click()
  await button(b, 'Close').click()
  await messages(b.page).filter({ hasText: 'Four in a Row' }).click()
  for (let i = 0; i < 3; i++) {
    await button(a, /Column 1,/).click()
    await button(b, /Column 2,/).click()
  }
  await button(a, /Column 1,/).click()
  await expect(b.page.getByRole('status').filter({ hasText: 'Alice won!' })).toBeVisible()
  await button(b, 'Play again').click()
  await expect(button(b, /Column 1,/)).toBeEnabled()
  // Alice joins that one rather than starting a second.
  await expect(a.page.getByText('Bob started another game.')).toBeVisible()
  await expect(button(a, 'Play again')).toHaveCount(0)
  await a.page.screenshot({ path: test.info().outputPath('join.png') })
  await button(a, 'Join Bob').click()
  await button(b, /Column 1,/).click()
  await button(a, /Column 2,/).click()
  await expect(b.page.getByRole('status').filter({ hasText: 'Your turn' })).toBeVisible()
  await a.context.close()
  await b.context.close()
})

test('a deleted room can be rejoined and used before peers return', async ({ browser }) => {
  const a = await person(browser, 'Alice')
  const b = await person(browser, 'Bob')
  const link = await createChat(a.page, 'Meetup')
  await openInvite(b, link)
  await send(a.page, 'first plan')
  await expect(messages(b.page).filter({ hasText: 'first plan' })).toBeVisible()
  await b.page.close()
  await a.page.getByRole('button', { name: 'Chat details' }).click()
  await a.page.getByRole('button', { name: /Delete chat from/ }).click()
  await a.page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(a.page.getByRole('button', { name: 'Start a chat' })).toBeVisible()
  await a.page.reload()
  await openInvite(a, link)
  await send(a.page, 'second plan')
  await expect(messages(a.page).filter({ hasText: 'second plan' })).toBeVisible()
  b.page = await b.context.newPage()
  await openChat(b.page, /Meetup/)
  await expect(messages(b.page)).toHaveText(['first plan', 'second plan'])
  await a.context.close()
  await b.context.close()
})

test('emojis go into the message where the cursor is, and any emoji can be a reaction', async ({ browser }) => {
  const a = await person(browser, 'Alice')
  const b = await person(browser, 'Bob')
  await openInvite(b, await createChat(a.page))
  const box = a.page.getByRole('textbox', { name: 'Message' })
  await box.fill('Well done!')
  await a.page.getByRole('button', { name: 'Emojis', exact: true }).click()
  const picker = a.page.getByRole('group', { name: 'Emojis' })
  await picker.getByRole('button', { name: '🎉', exact: true }).first().click()
  await picker.getByRole('button', { name: '🏆', exact: true }).first().click()
  await expect(box).toHaveValue('Well done!🎉🏆')
  await a.page.screenshot({ path: test.info().outputPath('emojis.png') })
  await a.page.getByRole('button', { name: 'Send', exact: true }).click()
  await messages(b.page).filter({ hasText: 'Well done!🎉🏆' }).click()
  await b.page.getByRole('button', { name: 'More emojis' }).click()
  await b.page.getByRole('group', { name: 'Emojis' }).getByRole('button', { name: '🦄', exact: true }).click()
  await expect(a.page.getByRole('button', { name: '🦄 1' })).toBeVisible()
  await a.context.close()
  await b.context.close()
})
