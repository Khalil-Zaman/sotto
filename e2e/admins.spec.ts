import { expect, test, type Page } from '@playwright/test'
import { createChat, messages, openChat, openInvite, person, send } from './helpers'

const details = (page: Page) => page.getByRole('button', { name: 'Chat details' }).click()
const back = (page: Page) => page.getByRole('button', { name: 'Back', exact: true }).click()
const option = async (page: Page, who: string, what: string) => {
  await page.getByRole('button', { name: `${who}, options` }).click()
  await page.getByRole('dialog').getByRole('button', { name: what }).click()
}

test('an admin removes someone, makes another admin, and they lock the chat', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const carol = await person(browser, 'Carol')
  const eve = await person(browser, 'Eve')
  const shot = (name: string) => ({ path: test.info().outputPath(name + '.png') })
  try {
    const link = await createChat(alice.page, 'Family')
    await openInvite(bob, link)
    await openInvite(carol, link)
    await send(carol.page, 'Hi from Carol')
    await expect(messages(alice.page)).toHaveText(['Hi from Carol'])
    await expect(messages(bob.page)).toHaveText(['Hi from Carol'])

    // Bob can't remove anyone.
    await details(bob.page)
    await expect(bob.page.getByRole('button', { name: 'Alice, options' })).toContainText('Admin')
    await bob.page.getByRole('button', { name: 'Carol, options' }).click()
    await expect(bob.page.getByRole('dialog')).toContainText('Only admins can remove people')
    await expect(bob.page.getByRole('button', { name: 'Remove from chat' })).toHaveCount(0)
    await bob.page.keyboard.press('Escape')
    await back(bob.page)

    await details(alice.page)
    await alice.page.screenshot(shot('details'))
    await alice.page.getByRole('button', { name: 'Carol, options' }).click()
    await alice.page.screenshot(shot('member'))
    await alice.page.getByRole('button', { name: 'Remove from chat' }).click()
    await alice.page.screenshot(shot('remove'))
    await alice.page.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(alice.page.getByRole('button', { name: 'Carol, options' })).toHaveCount(0)
    await option(alice.page, 'Bob', 'Make admin')
    await expect(alice.page.getByRole('button', { name: 'Bob, options' })).toContainText('Admin')
    await back(alice.page)

    await expect(carol.page.getByText('You’re no longer in this chat')).toBeVisible()
    await expect(carol.page.getByRole('textbox', { name: 'Message' })).toHaveCount(0)
    await carol.page.screenshot(shot('removed'))

    // The two who stay find each other again under the new key, with everything still there.
    await expect(alice.page.getByTestId('chat-status')).toHaveText('online', { timeout: 30_000 })
    await send(alice.page, 'Just us now')
    await expect(messages(bob.page)).toHaveText(['Hi from Carol', 'Just us now'])
    await expect(bob.page.getByTestId('admin-note')).toHaveText(['Alice removed Carol', 'Alice made you an admin'])
    await expect(bob.page.getByTestId('message').first()).toContainText('Hi from Carol')
    await bob.page.screenshot(shot('after'))
    await expect(messages(carol.page)).toHaveText(['Hi from Carol'])
    await carol.page.reload()
    await expect(carol.page.getByText('You’re no longer in this chat')).toBeVisible()
    await expect(messages(carol.page)).toHaveText(['Hi from Carol'])

    // Now an admin, Bob locks it.
    await details(bob.page)
    await bob.page.getByRole('button', { name: 'Lock chat' }).click()
    await expect(bob.page.getByText('Locked. Only admins can add people.')).toBeVisible()
    await bob.page.getByRole('button', { name: 'Add people' }).click()
    await expect(bob.page.getByTestId('invite-link')).toHaveCount(0)
    await bob.page.keyboard.press('Escape')
    await bob.page.screenshot(shot('locked'))
    await expect(alice.page.getByTestId('admin-note').last()).toHaveText('Bob locked the chat. Old invite links no longer work.')
    await openInvite(eve, link)
    await eve.page.waitForTimeout(3000)
    await expect(messages(eve.page)).toHaveCount(0)

    // Unlocked, a new link brings Carol back to the same chat.
    await bob.page.getByRole('button', { name: 'Unlock' }).click()
    await bob.page.getByRole('button', { name: 'Add people' }).click()
    const fresh = (await bob.page.getByTestId('invite-link').textContent())!.trim()
    await bob.page.keyboard.press('Escape')
    await openInvite(carol, fresh)
    await send(carol.page, 'Back again')
    await expect(messages(alice.page)).toHaveText(['Hi from Carol', 'Just us now', 'Back again'], { timeout: 30_000 })
    await expect(messages(carol.page)).toHaveText(['Hi from Carol', 'Just us now', 'Back again'])
  } finally {
    await Promise.all([alice, bob, carol, eve].map(p => p.context.close()))
  }
})

test('adding someone from another chat, while a member who was away catches up through the relay', async ({ browser }) => {
  const alice = await person(browser, 'Alice', { offline: true })
  const bob = await person(browser, 'Bob', { offline: true })
  const dan = await person(browser, 'Dan', { offline: true })
  const shot = (name: string) => ({ path: test.info().outputPath(name + '.png') })
  try {
    await openInvite(dan, await createChat(alice.page))
    await expect(alice.page.getByTestId('chat-title')).toHaveText('Dan')
    await alice.page.goto('./')
    const link = await createChat(alice.page, 'Family')
    await openInvite(bob, link)
    await send(alice.page, 'Welcome')
    await expect(messages(bob.page)).toHaveText(['Welcome'])
    await bob.page.goto('about:blank') // Bob's app is closed

    await details(alice.page)
    await alice.page.getByRole('button', { name: 'Lock chat' }).click()
    await expect(alice.page.getByRole('button', { name: 'Unlock' })).toBeVisible()
    await alice.page.getByRole('button', { name: 'Add people' }).click()
    await alice.page.screenshot(shot('add'))
    await alice.page.getByRole('button', { name: 'Add Dan' }).click()
    await expect(alice.page.getByRole('dialog').getByText('Asked', { exact: true })).toBeVisible()
    await alice.page.keyboard.press('Escape')
    await expect(alice.page.getByText('Asked to join')).toBeVisible()
    await back(alice.page)

    await dan.page.goto('./')
    const ask = dan.page.getByRole('region', { name: 'Chat invitation' })
    await expect(ask).toContainText('Alice wants to add you to Family', { timeout: 30_000 })
    await dan.page.screenshot(shot('ask'))
    await ask.getByRole('button', { name: 'Join' }).click()
    await expect(dan.page.getByTestId('chat-title')).toHaveText('Family')
    await expect(messages(dan.page)).toHaveText(['Welcome'], { timeout: 30_000 })
    await send(dan.page, 'Hello all')
    await expect(messages(alice.page)).toHaveText(['Welcome', 'Hello all'], { timeout: 30_000 })
    await expect.poll(() => dan.page.evaluate(() => new Promise<boolean>(resolve => {
      const open = indexedDB.open('sotto')
      open.onsuccess = () => {
        const all = open.result.transaction('events').objectStore('events').getAll()
        all.onsuccess = () => {
          open.result.close()
          resolve((all.result as { type: string; queuedUntil?: number; acked?: boolean }[]).some(e => e.type === 'chat' && e.acked && !!e.queuedUntil))
        }
      }
    })), { timeout: 20_000 }).toBe(true) // the relay has Dan's message
    await alice.page.goto('about:blank')
    await dan.page.goto('about:blank')

    // Nobody else is connected: Bob learns of the lock, the new key and Dan from the relay alone.
    await openChat(bob.page, /Family/)
    await expect(messages(bob.page)).toHaveText(['Welcome', 'Hello all'], { timeout: 45_000 })
    await expect(bob.page.getByTestId('admin-note')).toHaveText([/Alice locked the chat/, 'Alice added Dan'])
    await dan.page.goto('./')
    await expect(dan.page.getByRole('region', { name: 'Chat invitation' })).toHaveCount(0)
  } finally {
    await Promise.all([alice, bob, dan].map(p => p.context.close()))
  }
})
