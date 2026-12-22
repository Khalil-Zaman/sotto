import { test, expect } from '@playwright/test'
import { createChat, openInvite, person } from './helpers'

test('plays the computer without a chat, and picks up where it stopped', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Play a game on your own' }).click()
  await page.getByRole('button', { name: /Noughts and Crosses/ }).click()
  await page.getByRole('radio', { name: 'Hard' }).click()
  await page.getByRole('button', { name: /Square A1/ }).click()
  await expect(page.getByRole('status')).toHaveText('Your turn')
  await expect(page.getByRole('button', { name: /Square B2/ })).toHaveText('O') // the only move that doesn't lose
  await page.reload()
  await expect(page.getByRole('button', { name: /Square A1/ })).toHaveText('X')
  await expect(page.getByRole('radio', { name: 'Hard' })).toBeChecked()

  await page.goto('./#/solo/chess')
  await page.getByRole('button', { name: /^e2/ }).click()
  await page.getByRole('button', { name: /^e4/ }).click()
  await expect(page.getByRole('status')).toHaveText('Your turn', { timeout: 10_000 })
  await expect(page.getByText(/Last move/)).not.toContainText('e2–e4')
  await page.screenshot({ path: test.info().outputPath('chess.png') })

  await page.goto('./#/solo/rummy')
  await page.getByRole('button', { name: 'Draw from deck' }).click({ timeout: 20_000 }) // the computer starts
  await page.getByLabel('Your cards').getByRole('button').nth(1).click()
  await page.getByRole('button', { name: /^Discard / }).click()
  await expect(page.getByRole('button', { name: 'Draw from deck' })).toBeVisible({ timeout: 20_000 })
  await page.screenshot({ path: test.info().outputPath('rummy.png') })
  await page.getByRole('button', { name: 'New game', exact: true }).click()
  await page.getByRole('button', { name: 'New game', exact: true }).click()
  await expect(page.getByText('Give up this game?')).toHaveCount(0)
})

test('asks for a name before joining, and the invite still works after a reload', async ({ browser }) => {
  const a = await person(browser, 'Alice')
  const link = await createChat(a.page)
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('./' + link.slice(link.indexOf('#')))
  await expect(page.getByLabel('What’s your name?')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('name.png') })
  await page.reload()
  await page.getByLabel('What’s your name?').fill('Zara')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByTestId('chat-title')).toBeVisible()
  expect(page.url()).not.toContain('join=')
  await expect(a.page.getByTestId('chat-title')).toHaveText('Zara')
  await context.close()
  await a.context.close()
})

test('someone with a made-up name in a chat is asked for theirs', async ({ browser }) => {
  const a = await person(browser, 'Golden Owl')
  await a.page.getByRole('button', { name: 'Start a room' }).click()
  await a.page.getByRole('button', { name: 'Create and get invite link' }).click()
  await a.page.getByLabel('What’s your name?').fill('Omar')
  await a.page.getByRole('button', { name: 'Continue' }).click()
  const link = (await a.page.getByTestId('invite-link').textContent())! // still offered afterwards
  const b = await person(browser, 'Bob')
  await openInvite(b, link)
  await expect(b.page.getByTestId('chat-title')).toHaveText('Omar')
  await a.context.close()
  await b.context.close()
})
