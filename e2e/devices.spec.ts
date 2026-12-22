import { expect, test } from '@playwright/test'
import { createChat, messages, openChat, openInvite, person, send } from './helpers'

test('an existing signing key becomes the primary identity without changing the safety code or member count', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const p = bob.page
  try {
    await openInvite(bob, await createChat(alice.page, 'Weekend'))
    await send(alice.page, 'Before upgrade')
    await expect(messages(p)).toHaveText(['Before upgrade'])
    await p.getByRole('button', { name: 'Back to chats' }).click()
    await p.getByRole('button', { name: 'Settings and profile' }).click()
    const code = p.getByText(/^Safety code /)
    await expect(code).toHaveText(/Safety code [0-9]/)
    const before = await code.innerText()
    // Recreate the persisted pre-v3 profile without reading key material into the test runner.
    await p.evaluate(() => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('sotto')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('self', 'readwrite')
        const store = tx.objectStore('self')
        const profile = store.get('self')
        profile.onsuccess = () => {
          const record = profile.result
          delete record.personKey
          store.put(record, 'self')
        }
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => reject(tx.error)
      }
    }))
    await p.reload()
    await p.getByText('Advanced', { exact: true }).click()
    await expect(p.getByText('Primary device', { exact: true })).toBeVisible()
    await expect(code).toHaveText(before)
    await openChat(p, /Weekend/)
    await send(p, 'After upgrade')
    await expect(messages(alice.page)).toHaveText(['Before upgrade', 'After upgrade'])
    for (const page of [p, alice.page]) {
      await page.getByRole('button', { name: 'Chat details' }).click()
      await page.getByText('Advanced', { exact: true }).click()
      await expect(page.getByText('Members · 2')).toBeVisible()
      await expect(page.getByText(/Everyone in this chat has confirmed/)).toBeVisible()
    }
  } finally {
    await Promise.all([alice.context.close(), bob.context.close()])
  }
})
