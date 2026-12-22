import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test'

export interface Person {
  name: string
  context: BrowserContext
  page: Page
}

/**
 * A person = an isolated browser context (own IndexedDB, own identity).
 * Offline delivery is on by default in the app. Most tests check the direct
 * path, which a relay would mask, so they turn it off unless they ask for it.
 */
export async function person(browser: Browser, name: string, { offline = false } = {}): Promise<Person> {
  const context = await browser.newContext()
  const page = await context.newPage()
  page.on('pageerror', (err) => console.log(`[${name}] pageerror: ${err.message}`))
  await page.goto('./')
  await setName(page, name)
  if (!offline) {
    await page.goto('./#/settings')
    await page.getByText('Advanced', { exact: true }).click()
    await page.getByText('Offline delivery', { exact: true }).click()
    await expect(page.getByRole('switch', { name: /Offline delivery/ })).not.toBeChecked()
    await page.goto('./#/')
  }
  return { name, context, page }
}

/** Set the display name via Settings so messages are attributable in assertions. */
export async function setName(page: Page, name: string) {
  await page.getByRole('button', { name: 'Settings and profile' }).click()
  await page.getByRole('button', { name: /Safety code/ }).click()
  const input = page.getByLabel('Name')
  await input.fill(name)
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
}

/** Create a chat and return its invite link. */
export async function createChat(page: Page, title = ''): Promise<string> {
  const start = page.getByRole('button', { name: /Start a chat|New chat/ }).first()
  await start.click()
  if (title) await page.getByLabel(/Chat name/).fill(title)
  await page.getByRole('button', { name: 'Create and get invite link' }).click()
  const link = (await page.getByTestId('invite-link').textContent())!.trim()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  return link
}

export async function openInvite(p: Person, link: string) {
  // invite links are absolute; keep the test server's origin
  const hash = link.slice(link.indexOf('#'))
  await p.page.goto('./' + hash)
  await expect(p.page.getByTestId('chat-title')).toBeVisible()
}

export async function send(page: Page, text: string) {
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

export function messages(page: Page) {
  return page.getByTestId('message-text')
}

export async function openChat(page: Page, title: string | RegExp) {
  await page.goto('./')
  await page.getByRole('button', { name: title }).first().click()
  await expect(page.getByTestId('chat-title')).toBeVisible()
}
