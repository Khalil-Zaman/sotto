import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { zip } from '../src/test/zip'

const lines = Array.from({ length: 900 }, (_, i) =>
  `${String(1 + Math.floor(i / 40)).padStart(2, '0')}/11/2026, ${String(8 + Math.floor((i % 40) / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')} - ${i % 3 ? 'Sara' : 'Omar'}: Message number ${i}`)
lines[10] = lines[10]!.replace(/: .*/, ': the biryani recipe <b>not bold</b> https://example.com/x')
lines.push('24/11/2026, 09:00 - Sara: IMG-1.png (file attached)', 'Our garden', '24/11/2026, 09:01 - Omar: VID-1.mp4 (file attached)', '24/11/2026, 09:01 - Omar: ', '24/11/2026, 09:02 - Sara: The end')

test('imports a WhatsApp chat with a photo, searches it, and deletes it', async ({ page }) => {
  const outside: string[] = []
  page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(r.url())) outside.push(r.url()) })
  await page.goto('./')
  await page.getByRole('button', { name: 'Import a WhatsApp chat' }).click()
  await expect(page.getByText('Choose the file', { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('start.png') })
  const input = page.locator('input[type=file]')
  await input.setInputFiles({ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('eggs, milk') })
  await expect(page.getByRole('alert')).toContainText('doesn’t look like a WhatsApp chat')
  await input.setInputFiles({ name: 'WhatsApp Chat with Sara.zip', mimeType: 'application/zip', buffer: zip({ 'WhatsApp Chat with Sara.txt': lines.join('\n'), 'IMG-1.png': readFileSync('public/icon-192.png') }) })
  await expect(page.getByText('904 messages · 1 photo')).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Omar' })).toBeChecked()
  await page.screenshot({ path: test.info().outputPath('who.png') })
  await page.getByRole('button', { name: 'Import chat' }).click()

  const message = (text: string) => page.getByTestId('imported').filter({ hasText: text })
  await expect(message('The end')).toBeInViewport()
  await expect(message('VID-1')).toHaveCount(0)
  await expect(page.getByText('🎬 Video · not imported')).toBeVisible()
  await expect(page.getByText('💬 Message · not imported')).toBeVisible()
  await expect.poll(() => page.getByRole('button', { name: 'Photo from Sara' }).locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(192)
  await page.waitForTimeout(300)
  await page.screenshot({ path: test.info().outputPath('chat.png') })
  await page.getByRole('button', { name: 'Photo from Sara' }).click()
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()

  // Scrolling up reaches the start, without jumping past anything.
  expect(await page.getByTestId('imported').count()).toBeLessThan(400)
  const seen = new Set<number>()
  await expect(async () => {
    for (const n of await page.getByTestId('imported').evaluateAll(l => l.map(e => Number((e as HTMLElement).dataset.index)))) seen.add(n)
    await page.getByLabel('Messages').evaluate(e => { e.scrollTop = 0 })
    await expect(message('Message number 0')).toBeVisible({ timeout: 300 })
  }).toPass()
  await page.getByLabel('Search this chat').fill('BIRYANI')
  await page.getByRole('button', { name: /biryani/ }).click()
  await expect(message('<b>not bold</b>')).toBeInViewport()
  await expect(page.getByRole('link', { name: 'https://example.com/x' })).toHaveAttribute('rel', /noopener/)

  await page.goto('./#/')
  await page.reload()
  await page.getByRole('button', { name: /Sara.*904 messages/ }).click()
  await expect(message('The end')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0) // read-only
  await page.getByRole('button', { name: 'Delete imported chat' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Import a WhatsApp chat' })).toBeVisible()
  await expect(page.getByText('Imported from WhatsApp')).toHaveCount(0)
  expect(outside).toEqual([]) // nothing left the device
})

test('takes a chat shared from WhatsApp on Android', async ({ page, context, baseURL }) => {
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  const { share_target: { action, params } } = await page.evaluate(async () => await (await fetch('manifest.webmanifest')).json() as { share_target: { action: string; params: { files: { name: string }[] } } })
  await page.close()
  // Android opens the app by posting a form from outside it, as this blank page does.
  const app = await context.newPage()
  await app.setContent(`<form method="post" enctype="multipart/form-data" action="${baseURL}${action}"><input type="file" multiple name="${params.files[0]!.name}"><button>Share</button></form>`)
  // WhatsApp also sends a note about the chat, which Chrome turns into a file of its own and puts first.
  await app.locator('input').setInputFiles([
    { name: 'shared.txt', mimeType: 'text/plain', buffer: Buffer.from('Chat history is attached as "WhatsApp Chat with Sara.txt" to this message.') },
    { name: 'WhatsApp Chat with Sara.txt', mimeType: 'text/plain', buffer: Buffer.from(lines.join('\n')) },
  ])
  await app.getByRole('button', { name: 'Share' }).click()
  await expect(app).toHaveURL(/#\/import$/)
  await expect(app.getByRole('heading', { name: 'Sara' })).toBeVisible()
  await expect(app.getByText('904 messages')).toBeVisible()
  await expect(app.getByText(/Only import it if you just exported it/)).toBeVisible()
  await app.reload()
  await expect(app.getByText('Choose the file', { exact: true })).toBeVisible() // taken once
})
