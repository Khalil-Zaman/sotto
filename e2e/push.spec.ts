import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { createChat, messages, openInvite, person, send } from './helpers'

const service = `http://127.0.0.1:${Number(process.env.E2E_RELAY_PORT ?? 7791) + 1000}`

/** Headless Chromium has no push service, so stand in for the browser vendor and nothing else. */
function browserPush(id: string) {
  const ecdh = createECDH('prime256v1')
  const pub = ecdh.generateKeys()
  const auth = randomBytes(16)
  const open = (body: Buffer) => {
    const sender = body.subarray(21, 86)
    const root = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, sender]), 32))
    const derive = (info: string, n: number) => Buffer.from(hkdfSync('sha256', root, body.subarray(0, 16), info, n))
    const cipher = createDecipheriv('aes-128-gcm', derive('Content-Encoding: aes128gcm\0', 16), derive('Content-Encoding: nonce\0', 12))
    cipher.setAuthTag(body.subarray(-16))
    return Buffer.concat([cipher.update(body.subarray(86, -16)), cipher.final()]).subarray(0, -1).toString()
  }
  const init = { endpoint: `${service}/send/${id}`, p256dh: [...pub], auth: [...auth] }
  return { open, init }
}

test('a closed app gets a notification with the message, and its chat has the message', async ({ browser, baseURL }) => {
  const a = await person(browser, 'Alice', { offline: true })
  const b = await person(browser, 'Bob', { offline: true })
  const id = randomBytes(8).toString('hex')
  const { open, init } = browserPush(id)
  await b.context.grantPermissions(['notifications'], { origin: new URL(baseURL!).origin })
  await b.context.addInitScript(({ endpoint, p256dh, auth }) => {
    // Headless Chromium grants the request but keeps telling pages 'denied'.
    Object.defineProperty(Notification, 'permission', { get: () => localStorage.getItem('test-asked') ? 'granted' : 'default' })
    Notification.requestPermission = async () => { localStorage.setItem('test-asked', '1'); return 'granted' }
    let live = localStorage.getItem('test-sub') === '1'
    const sub = { endpoint, getKey: (n: string) => new Uint8Array(n === 'auth' ? auth : p256dh).buffer,
      unsubscribe: async () => { live = false; localStorage.removeItem('test-sub'); return true } }
    PushManager.prototype.subscribe = async () => { live = true; localStorage.setItem('test-sub', '1'); return sub as unknown as PushSubscription }
    PushManager.prototype.getSubscription = async () => live ? sub as unknown as PushSubscription : null
  }, init)
  await b.page.reload()

  await openInvite(b, await createChat(a.page))
  await b.page.goto('./#/')
  await b.page.getByRole('button', { name: 'Settings and profile' }).click() // any tap: they're on by default
  await expect(b.page.getByText('Notifications are off')).toHaveCount(0)
  await b.page.goto('./#/settings')
  await expect(b.page.getByRole('switch', { name: /New messages/ })).toBeChecked()
  type Received = { to: string; headers: Record<string, string>; body: string }
  const received = async () => (await (await fetch(service + '/received')).json() as Received[]).filter(r => r.to === id)
  await b.page.getByRole('button', { name: 'Send me a test' }).click()
  await expect(b.page.getByText(/^Sent\. It should appear/)).toBeVisible()
  expect(open(Buffer.from((await received())[0]!.body, 'base64url'))).toBe('{"test":true}')
  // Alice learns the address through the relay before Bob leaves.
  const targets = () => a.page.evaluate(() => new Promise<number>(resolve => {
    const open = indexedDB.open('sotto')
    open.onsuccess = () => {
      const all = open.result.transaction('rooms').objectStore('rooms').getAll()
      all.onsuccess = () => { open.result.close(); resolve(all.result[0]?.pushTargets?.length ?? 0) }
    }
  }))
  await expect.poll(async () => {
    await a.page.evaluate(() => window.dispatchEvent(new Event('online')))
    return targets()
  }, { timeout: 30_000 }).toBe(1)
  await b.page.goto('about:blank')
  await a.page.getByRole('button', { name: 'Chat details' }).click()
  await expect(a.page.getByText('Gets notifications')).toBeVisible()
  await a.page.getByRole('button', { name: 'Back' }).click()
  await send(a.page, 'Dinner at 8?')

  await expect.poll(async () => (await received()).length, { timeout: 30_000 }).toBe(2)
  const push = (await received())[1]
  expect(push!.headers['content-encoding']).toBe('aes128gcm')
  expect(push!.headers.authorization).toMatch(/^vapid t=/)
  const data = open(Buffer.from(push!.body, 'base64url'))
  expect(data).not.toContain('Dinner') // still sealed with the room key inside the push encryption

  // Hand it to Bob's real service worker, as the browser would.
  const worker = b.context.serviceWorkers()[0]!
  // Headless Chromium can't display notifications, so note what the worker asks for.
  await worker.evaluate(() => {
    const shown: unknown[] = []
    Object.assign(globalThis, { shown })
    // Headless Chromium also crashes the worker on this; real browsers don't.
    Object.defineProperty(navigator, 'setAppBadge', { value: async () => { Object.assign(globalThis, { badged: true }) } })
    ServiceWorkerRegistration.prototype.showNotification = async (title, options) => { shown.push({ title, ...options }) }
  })
  const cdp = await b.context.newCDPSession(b.page)
  const registration = new Promise<string>(resolve => cdp.on('ServiceWorker.workerRegistrationUpdated', e => {
    const r = e.registrations.find(r => !r.isDeleted)
    if (r) resolve(r.registrationId)
  }))
  await cdp.send('ServiceWorker.enable')
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(baseURL!).origin, registrationId: await registration, data })
  const shown = () => worker.evaluate(() => (globalThis as unknown as { shown: { title: string; body: string; tag: string }[] }).shown)
  await expect.poll(shown).toMatchObject([{ title: 'Alice', body: 'Dinner at 8?' }])
  await expect.poll(() => worker.evaluate(() => (globalThis as unknown as { badged?: boolean }).badged)).toBe(true)

  // A game invitation and the opening move each reach someone who isn't playing yet.
  await a.page.getByRole('button', { name: 'Games', exact: true }).click()
  await a.page.getByRole('button', { name: /^Chess/ }).click()
  await expect.poll(async () => (await received()).length, { timeout: 15_000 }).toBe(3)
  await a.page.getByRole('button', { name: /^e2/i }).click()
  await a.page.getByRole('button', { name: /^e4/i }).click()
  await expect.poll(async () => (await received()).length, { timeout: 15_000 }).toBe(4)

  // Opening that chat finds the message.
  await a.context.close()
  await b.page.goto('./#/c/' + (await shown())[0]!.tag)
  await expect(messages(b.page).first()).toHaveText('Dinner at 8?')

  await b.page.goto('./#/settings')
  await b.page.getByText('New messages', { exact: true }).click()
  await expect(b.page.getByRole('switch', { name: /New messages/ })).not.toBeChecked()
  // Turned off stays off.
  await b.page.reload()
  await b.page.getByRole('button', { name: 'Back', exact: true }).click()
  await b.page.goto('./#/settings')
  await b.page.waitForTimeout(500)
  await expect(b.page.getByRole('switch', { name: /New messages/ })).not.toBeChecked()
  await b.context.close()
})

test('sets up notifications the phone already allows, and replaces an address the browser dropped', async ({ browser }) => {
  const b = await person(browser, 'Bob', { offline: true })
  await b.context.addInitScript(() => {
    // The browser's own state: allowed, and whichever address it holds now.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
    const held = () => localStorage.getItem('test-sub')
    const sub = () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + held(), getKey: (n: string) => new Uint8Array(n === 'auth' ? 16 : 65).fill(4).buffer,
      unsubscribe: async () => { localStorage.removeItem('test-sub'); return true } }) as unknown as PushSubscription
    PushManager.prototype.subscribe = async () => {
      const n = Number(localStorage.getItem('test-count')) + 1
      localStorage.setItem('test-count', String(n))
      localStorage.setItem('test-sub', 'address' + n)
      return sub()
    }
    PushManager.prototype.getSubscription = async () => held() ? sub() : null
  })
  await b.page.reload()
  await createChat(b.page)
  const back = () => b.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')) })
  /** The address the chat's members have been told, once a relay has it. */
  const announced = () => b.page.evaluate(() => new Promise<string | undefined>(resolve => {
    const open = indexedDB.open('sotto')
    open.onsuccess = () => {
      const all = open.result.transaction('rooms').objectStore('rooms').getAll()
      all.onsuccess = () => { open.result.close(); resolve((all.result[0] as { pushSent?: { endpoint: string } } | undefined)?.pushSent?.endpoint.split('/').at(-1)) }
    }
  }))
  await back()
  await expect.poll(announced).toBe('address1')
  await back()
  await b.page.waitForTimeout(500)
  expect(await announced()).toBe('address1') // nothing changed, so nothing to renew
  await b.page.evaluate(() => localStorage.removeItem('test-sub'))
  await back()
  await expect.poll(announced).toBe('address2')
  // Android phones do this repeatedly when the browser's own notifications are off, so say how to stop it.
  if (test.info().project.name === 'phone') {
    await b.page.goto('./#/')
    await expect(b.page.getByText('You may have missed notifications')).toBeVisible()
    await b.page.screenshot({ path: test.info().outputPath('lost.png') })
    await b.page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect(b.page.getByText('You may have missed notifications')).toHaveCount(0)
  }
  // Turning them off is respected.
  await b.page.goto('./#/settings')
  await b.page.getByText('New messages', { exact: true }).click()
  await expect.poll(announced).toBe('')
  await back()
  await b.page.getByRole('button', { name: 'Back' }).click()
  await b.page.waitForTimeout(500)
  expect(await b.page.evaluate(() => localStorage.getItem('test-count'))).toBe('2')
  await b.context.close()
})
