import { test, expect, type Page } from '@playwright/test'
import { person, createChat } from './helpers'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } })
test('records and plays a voice note and short video with simulated devices', async ({ browser }) => {
  const a = await person(browser, 'Alice')
  await createChat(a.page)
  for (const [kind, tag] of [['Voice note', 'audio'], ['Record video', 'video']] as const) {
    await button(a.page, 'Create snap').click()
    await a.page.getByRole('button', { name: new RegExp(kind) }).click()
    await expect(button(a.page, 'Stop recording')).toBeVisible()
    await a.page.waitForFunction(() => {
      const video = document.querySelector('video')
      return !video?.srcObject || video.currentTime > 0
    })
    await expect(a.page.getByRole('timer')).toHaveText(/Recording · [1-9]/)
    await button(a.page, 'Stop recording').click()
    const media = a.page.locator(tag + '[controls]')
    await expect(media).toBeVisible()
    await expect.poll(() => media.evaluate((m: HTMLMediaElement) => m.readyState)).toBeGreaterThan(0)
    await button(a.page, 'Send to room').click()
    await a.page.getByRole('dialog').getByRole('button', { name: tag === 'audio' ? /You · Voice note/ : /You · Video/ }).click()
    await expect.poll(() => media.evaluate((m: HTMLMediaElement) => m.readyState)).toBeGreaterThan(0)
    await button(a.page, 'Close').click()
  }
  await a.context.close()
})
