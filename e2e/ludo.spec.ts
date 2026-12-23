import { expect, test } from '@playwright/test'
import { applyPlay, deal, options, playText } from '../src/messaging/cards'
import { createChat, messages, openInvite, person, type Person } from './helpers'

test('two people and a computer player play Ludo, found by searching, and pick up after a reload', async ({ browser }) => {
  test.setTimeout(120_000)
  const people = await Promise.all(['Alice', 'Bob'].map(n => person(browser, n)))
  const [alice, bob] = people as [Person, Person]
  await openInvite(bob, await createChat(alice.page))
  await expect(alice.page.getByRole('button', { name: 'Chat details' })).toContainText('Bob') // it takes two
  const button = (p: Person, name: string | RegExp) => p.page.getByRole('button', { name, exact: true })
  await button(alice, 'Games').click()
  await alice.page.getByLabel('Search games').fill('zzz')
  await expect(alice.page.getByText('No game called “zzz”.')).toBeVisible()
  await alice.page.getByLabel('Search games').fill('parchisi')
  await alice.page.getByRole('button', { name: /^Ludo/ }).click()
  await alice.page.getByRole('button', { name: /^Quick/ }).click()
  await expect(button(alice, 'Start')).toBeDisabled()
  await messages(bob.page).filter({ hasText: 'Ludo · Join the table' }).click()
  await button(bob, 'Join table').click()
  await alice.page.getByRole('radio', { name: '1' }).click()
  await button(alice, 'Start').click()
  for (const p of people) {
    await expect(p.page.getByText('Amber')).toBeVisible()
    await expect(p.page.locator('.ludo-piece')).toHaveCount(6)
  }
  // Both boards end up showing the same places, whichever way round they are drawn.
  const places = (p: Person) => p.page.locator('.ludo-piece').evaluateAll(list => list.map(e => e.getAttribute('aria-label')!.replace(/^.*piece/, 'piece')))
  let turns = 0
  for (const end = Date.now() + 60_000; turns < 14 && Date.now() < end;) {
    for (const p of people) {
      const roll = button(p, 'Roll')
      if (!await roll.isVisible()) continue
      expect(await button(people.find(o => o !== p)!, 'Roll').isVisible()).toBe(false)
      await roll.click({ force: true })
      turns++
      await expect(p.page.getByRole('button', { name: /^You rolled [1-6]$/ })).toBeVisible()
      const choice = p.page.locator('.ludo-choice')
      await expect(async () => {
        if (await choice.count()) await choice.first().click({ force: true, timeout: 500 })
        expect(await p.page.getByRole('button', { name: /^You rolled/ }).count()).toBe(0)
      }).toPass({ timeout: 10_000 })
      if (turns === 5) {
        await p.page.reload()
        await messages(p.page).filter({ hasText: 'Ludo · Join the table' }).click()
      }
    }
    await alice.page.waitForTimeout(100)
  }
  expect(turns).toBeGreaterThanOrEqual(14)
  await expect.poll(async () => JSON.stringify(await places(alice)) === JSON.stringify(await places(bob)), { timeout: 15_000 }).toBe(true)
  await alice.page.screenshot({ path: test.info().outputPath('ludo.png') })
  await button(alice, 'All games').click()
  await expect(alice.page.getByText('Playing now')).toBeVisible()
  await expect(alice.page.getByRole('button', { name: /Ludo · You vs Bob vs Amber/ })).toBeVisible()
  await expect(alice.page.getByRole('button', { name: /^Checkers/ })).toHaveCount(0)
  await button(alice, 'Show all 13 games').click()
  await expect(alice.page.getByRole('button', { name: /^Checkers/ })).toBeVisible()
  await alice.page.screenshot({ path: test.info().outputPath('games.png') })
  await Promise.all(people.map(p => p.context.close()))
})

/** Solo moves that lead to a choice between two of your pieces on neighbouring squares. */
function neighbours() {
  for (let n = 0; n < 500; n++) {
    const seed = 'tap' + n
    const t = deal('ludo', 4, seed, 3)
    const moves: string[] = []
    while (!t.winners.length && moves.length < 60) {
      const plays = options(t)
      const [a, b] = t.ludo!.pieces[0]!
      if (plays.length === 2 && Math.abs(a! - b!) === 1 && Math.min(a!, b!) > 0 && Math.max(a!, b!) < 51) return { seed, moves, plays: plays.map(playText) }
      moves.push(playText(plays.at(-1)!))
      applyPlay(t, moves.at(-1)!)
    }
  }
  throw Error('none found')
}

test('a tap moves the piece it lands on, and New game clears the board', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const { seed, moves, plays } = neighbours()
  await page.goto('./')
  await page.evaluate(s => localStorage.setItem('sotto.solo.ludo', s), JSON.stringify({ game: 'ludo', level: 'Medium', seed, botStarts: false, moves }))
  const saved = () => page.evaluate(() => (JSON.parse(localStorage.getItem('sotto.solo.ludo')!) as { moves: string[] }).moves)
  for (const piece of [0, 1]) for (const side of [-.38, .38]) {
    await page.evaluate(([s, m]) => localStorage.setItem('sotto.solo.ludo', JSON.stringify({ ...JSON.parse(localStorage.getItem('sotto.solo.ludo')!), seed: s, moves: JSON.parse(m!) })), [seed, JSON.stringify(moves)])
    await page.goto('./#/solo')
    await page.reload()
    await expect(page.getByRole('button', { name: /^Ludo.*Continue/ })).toBeVisible()
    await page.getByRole('button', { name: /^Ludo/ }).click()
    await page.getByRole('button', { name: 'Roll', exact: true }).click({ force: true, timeout: 20_000 })
    const target = page.locator(`.ludo-choice[data-piece="${piece}"]`)
    await expect(target).toBeVisible()
    const box = (await target.boundingBox())!
    await page.mouse.click(box.x + box.width * (.5 + side), box.y + box.height / 2)
    await expect.poll(async () => (await saved()).length).toBe(moves.length + 1)
    expect((await saved()).at(-1)).toBe(plays[piece])
  }
  // Straight away, while the computer is still moving.
  await page.getByRole('button', { name: 'New game', exact: true }).click()
  await page.getByRole('button', { name: 'New game', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Roll', exact: true })).toBeVisible()
  await expect(page.locator('.ludo-piece[aria-label$=", 0 of 56"]')).toHaveCount(4)
  await expect(page.locator('.ludo-piece[aria-label$="not out yet"]')).toHaveCount(4)
  await page.getByRole('radio', { name: /Classic/ }).click()
  await expect(page.locator('.ludo-piece')).toHaveCount(16)
})
