import { expect, test } from '@playwright/test'
import { createChat, messages, openInvite, person, type Person } from './helpers'

const hand = (p: Person) => p.page.getByRole('group', { name: 'Cards' })

test('three people play a hand of Teen Do Paanch on one screen, and pick up after a reload', async ({ browser }) => {
  test.setTimeout(120_000)
  const people = await Promise.all(['Alice', 'Bob', 'Carol'].map(n => person(browser, n)))
  const [alice, bob, carol] = people as [Person, Person, Person]
  const link = await createChat(alice.page, 'Cousins')
  await openInvite(bob, link)
  await openInvite(carol, link)
  await expect(alice.page.getByRole('button', { name: 'Chat details' })).toContainText(/Bob.*Carol|Carol.*Bob/) // it takes three
  const button = (p: Person, name: string | RegExp) => p.page.getByRole('button', { name })
  await alice.page.getByRole('button', { name: 'Games', exact: true }).click()
  await button(alice, /^Teen Do Paanch/).click()
  await expect(button(alice, 'Invite someone')).toBeVisible()
  await expect(button(alice, 'Deal cards')).toHaveCount(0) // not yet
  await expect(bob.page.getByTitle('Waiting for you')).toHaveText('1')
  for (const p of [bob, carol]) {
    await messages(p.page).filter({ hasText: 'Teen Do Paanch · Join the table' }).click()
    await button(p, 'Join table').click()
    await expect(button(p, 'Join table')).toHaveCount(0)
  }
  await button(alice, 'Deal cards').click()
  const picker = (await Promise.all(people.map(async p => {
    await expect(hand(p).locator('[data-zone=hand]')).toHaveCount(5)
    return p.page.getByRole('status').filter({ hasText: 'Pick trumps' }).count()
  }))).indexOf(1)
  expect(picker).toBeGreaterThan(0) // the player after the dealer
  await button(people[picker]!, /^Spades$/).click()
  for (const p of people) {
    await expect(hand(p).locator('[data-zone=hand]')).toHaveCount(10)
    await expect(p.page.getByLabel('Trumps: Spades')).toBeVisible()
    await expect(hand(p).locator('[data-zone=hand]').last()).toBeInViewport({ ratio: 1 })
    await expect(hand(p).locator('[data-zone=hand]').first()).toBeInViewport({ ratio: 1 })
  }
  const turn = async () => {
    let at = -1
    await expect.poll(async () => {
      const open = await Promise.all(people.map(p => hand(p).locator('.st-can').count()))
      at = open.findIndex(n => n > 0)
      return open.filter(n => n > 0).length
    }).toBe(1) // never two players at once
    return people[at]!
  }
  // Nothing under the table, and nothing that lists what has been played.
  await expect(alice.page.getByText('How to play')).toHaveCount(0)
  expect(await alice.page.getByRole('dialog').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  await button(alice, 'Menu').click()
  await expect(alice.page.getByText('How to play')).toBeVisible()
  await expect(button(alice, 'End game')).toBeVisible()
  await alice.page.screenshot({ path: test.info().outputPath('menu.png') })
  await alice.page.keyboard.press('Escape')
  await button(alice, /^Game chat/).click()
  await expect(alice.page.getByText('Move history')).toHaveCount(0)
  await alice.page.getByLabel('Game message').fill('Good luck')
  await button(alice, 'Post').click()
  await alice.page.keyboard.press('Escape')
  await expect(button(bob, 'Game chat, 1 new')).toBeVisible()
  await expect(button(alice, 'Menu')).toBeVisible() // the game is still open
  for (let i = 0; i < 30; i++) {
    const p = await turn()
    const before = await hand(p).locator('[data-zone=hand]').count()
    await p.page.waitForTimeout(350) // a second tap this soon is ignored
    await hand(p).locator('.st-can').first().click()
    await expect(hand(p).locator('[data-zone=hand]')).toHaveCount(before - 1)
    if (i === 1) {
      await p.page.screenshot({ path: test.info().outputPath('teen.png') })
      await p.page.reload()
      await messages(p.page).filter({ hasText: 'Teen Do Paanch · Join the table' }).click()
      await expect(hand(p).locator('[data-zone=hand]')).toHaveCount(before - 1)
    }
  }
  await expect(alice.page.getByRole('group', { name: 'Cards' }).getByRole('img')).toHaveCount(3) // the last one can be seen
  for (const p of people) await expect(p.page.getByRole('status').filter({ hasText: 'Hand 1 done' })).toBeVisible()
  await expect(button(alice, 'Deal next hand')).toHaveCount(0)
  const dealer = people[picker]! // the deal moves on one seat
  await button(dealer, 'Deal next hand').click()
  for (const p of people) await expect(p.page.getByText('Hand 2 of 3')).toBeVisible()
  await Promise.all(people.map(p => p.context.close()))
})

test('plays Teen Do Paanch against the computer, and keeps the score until tapped', async ({ page }) => {
  await page.goto('./#/solo/teen')
  const cards = page.locator('.st-card[data-zone=hand]')
  await expect(page.getByLabel(/^Trumps: /)).toBeVisible()
  expect(await page.getByRole('main').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  for (let left = 10; left > 0; left--) {
    await expect(cards).toHaveCount(left)
    await cards.and(page.locator('.st-can')).first().click({ timeout: 15_000, delay: 20 })
    await expect(async () => {
      if (await cards.count() === left) await cards.and(page.locator('.st-can')).first().click({ timeout: 500 })
      expect(await cards.count()).toBe(left - 1)
    }).toPass()
  }
  await expect(page.getByRole('status')).toHaveText('Hand 1 done', { timeout: 15_000 })
  await page.waitForTimeout(2000)
  await expect(page.getByRole('status')).toHaveText('Hand 1 done')
  await page.getByRole('button', { name: 'Deal next hand' }).click()
  await expect(page.getByText('Hand 2 of 3')).toBeVisible()
})

test('two people can have the computer as the third player', async ({ browser }) => {
  const alice = await person(browser, 'Alice')
  const bob = await person(browser, 'Bob')
  const people = [alice, bob]
  const button = (p: Person, name: string | RegExp) => p.page.getByRole('button', { name })
  await openInvite(bob, await createChat(alice.page))
  await expect(alice.page.getByTestId('chat-title')).toContainText('Bob')
  await alice.page.getByRole('button', { name: 'Games', exact: true }).click()
  await button(alice, /^Teen Do Paanch/).click()
  await expect(button(alice, 'Invite someone')).toBeVisible()
  await messages(bob.page).filter({ hasText: 'Teen Do Paanch · Join the table' }).click()
  await button(bob, 'Join table').click()
  await button(alice, 'Add a computer player').click()
  await button(bob, /^Hearts$/).click({ timeout: 20_000 }) // Bob picks trumps in the first hand
  const held = (p: Person) => hand(p).locator('[data-zone=hand]')
  // Where a card sits on the page says nothing about which card it is.
  await expect(held(alice)).toHaveCount(10)
  const order = await hand(alice).locator('.st-card').evaluateAll(all => all.flatMap(el => el.getAttribute('aria-label') ?? []))
  const value = (c: string) => {
    const [rank, suit] = c.toLowerCase().split(' of ')
    const at = [['7', '8', '9', '10', 'jack', 'queen', 'king', 'ace'].indexOf(rank!), ['clubs', 'diamonds', 'hearts', 'spades'].indexOf(suit!)]
    expect(Math.min(...at)).toBeGreaterThanOrEqual(0)
    return at[0]! * 4 + at[1]!
  }
  expect(order).toHaveLength(10)
  expect(order.map(value)).not.toEqual(order.map(value).sort((x, y) => x - y))
  let shown = false
  for (let i = 0; i < 20; i++) {
    let at = -1
    await expect.poll(async () => (at = (await Promise.all(people.map(p => hand(p).locator('.st-can').count()))).findIndex(n => n > 0)), { intervals: [100] }).toBeGreaterThan(-1)
    const p = people[at]!
    const before = await held(p).count()
    await p.page.waitForTimeout(360)
    await hand(p).locator('.st-can').first().click()
    await expect(held(p)).toHaveCount(before - 1)
    // The computer waits its turn instead of answering at once.
    if (!shown && await p.page.getByText(/^Waiting for (?!Alice|Bob)/).isVisible()) {
      shown = true
      await p.page.screenshot({ path: test.info().outputPath('computer.png') })
    }
  }
  expect(shown).toBe(true)
  for (const p of people) await expect(p.page.getByRole('status').filter({ hasText: 'Hand 1 done' })).toBeVisible({ timeout: 15_000 })
  await alice.page.screenshot({ path: test.info().outputPath('score.png') })
  // Bob deals next. If he never comes back, Alice can still write to him or end the game.
  const card = alice.page.locator('.teen-score')
  await card.getByRole('button', { name: 'Game chat' }).click()
  await expect(alice.page.getByLabel('Game message')).toBeVisible()
  await alice.page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Menu' }).click()
  await button(alice, 'End game').click()
  await button(alice, 'End it').click()
  for (const p of people) await expect(p.page.getByRole('status').filter({ hasText: /ended/i }).first()).toBeVisible()
  await Promise.all(people.map(p => p.context.close()))
})
