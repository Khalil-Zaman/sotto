import { expect, test } from '@playwright/test'
import { createChat, messages, openChat, openInvite, person, send } from './helpers'

test('a restored backup waits for the room, then sends as the same person', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const phone = await person(browser, 'New phone')
  try {
    const link = await createChat(alice.page, 'Weekend')
    await openInvite(bob, link)
    await send(bob.page, 'From the old phone')
    await expect(messages(alice.page)).toHaveText(['From the old phone'])
    await bob.page.goto('./#/settings')
    await bob.page.getByText('Advanced', { exact: true }).click()
    await bob.page.getByRole('button', { name: /^Back ?up/ }).click()
    await bob.page.getByRole('button', { name: 'Show backup text' }).click()
    const backup = await bob.page.getByRole('dialog').locator('textarea, pre, code').first()
      .evaluate(el => (el as HTMLTextAreaElement).value ?? el.textContent)
    await bob.context.close()
    await alice.page.goto('about:blank')

    const p = phone.page
    await p.goto('./#/settings')
    await p.getByText('Advanced', { exact: true }).click()
    await p.getByRole('button', { name: 'Restore', exact: true }).click()
    await p.getByLabel('Backup text').fill(backup!)
    await p.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(p.getByRole('dialog')).toBeHidden()
    await openInvite(phone, link)
    await expect(p.getByText(/Identity restored/)).toBeVisible()
    await p.getByRole('textbox', { name: 'Message' }).fill('From the new phone')
    await expect(p.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()

    await openChat(alice.page, /Weekend/)
    await expect(p.getByText(/Identity restored/)).toBeHidden({ timeout: 30_000 })
    await p.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(messages(alice.page)).toHaveText(['From the old phone', 'From the new phone'])
    await alice.page.getByRole('button', { name: 'Chat details' }).click()
    await expect(alice.page.getByText('Members · 2')).toBeVisible()
  } finally {
    await Promise.all([alice, bob, phone].map(x => x.context.close()))
  }
})

test('marking someone inactive lets a message show as read', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const carol = await person(browser, 'Carol')
  try {
    const link = await createChat(alice.page, 'Weekend')
    await openInvite(bob, link)
    await openInvite(carol, link)
    await expect(alice.page.getByTestId('chat-status')).toContainText('Carol')
    await carol.context.close()
    await send(alice.page, 'Hello')
    await expect(messages(bob.page)).toHaveText(['Hello'])
    await expect(alice.page.locator('[data-state="sent"]')).toBeVisible()
    await alice.page.getByRole('button', { name: 'Chat details' }).click()
    await expect(alice.page.getByRole('button', { name: 'Carol, options' })).toContainText('offline', { timeout: 30_000 })
    await alice.page.getByRole('button', { name: 'Carol, options' }).click()
    await alice.page.getByRole('button', { name: 'Mark inactive' }).click()
    await expect(alice.page.getByRole('button', { name: 'Carol, options' })).toContainText('inactive')
    await alice.page.screenshot({ path: test.info().outputPath('inactive.png') })
    await alice.page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(alice.page.locator('[data-state="read"]')).toBeVisible()
  } finally {
    await Promise.all([alice, bob, carol].map(x => x.context.close()))
  }
})
