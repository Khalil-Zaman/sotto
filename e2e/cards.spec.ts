import { expect, test } from '@playwright/test'
import { createChat, messages, openInvite, person } from './helpers'

test('two people play Rummy: draw, discard, and pick up after a reload', async ({ browser }) => {
  const people = await Promise.all(['Alice', 'Bob'].map(name => person(browser, name)))
  const [host, bob] = people as [typeof people[0], typeof people[0]]
  await openInvite(bob, await createChat(host.page, 'Rummy night'))
  await expect(host.page.getByRole('button', { name: 'Chat details' })).toContainText('online') // it takes two
  const button = (p: typeof host, name: string | RegExp) => p.page.locator('[role=dialog], [aria-label=Games]').getByRole('button', { name })
  const hand = (p: typeof host) => p.page.getByRole('dialog').getByLabel('Your cards')
  await host.page.getByRole('button', { name: 'Games', exact: true }).click()
  await button(host, /^Rummy/).click()
  await expect(button(host, 'Deal cards')).toBeDisabled()
  await messages(bob.page).filter({ hasText: 'Rummy · Join the table' }).click()
  await button(bob, 'Join table').click()
  await button(host, 'Deal cards').click()
  for (const p of people) await expect(hand(p)).toContainText('Your hand · 10')
  // The player after the dealer starts, and can't discard before drawing.
  await expect(hand(bob).locator('button[aria-pressed]:enabled')).toHaveCount(0)
  await expect(button(host, 'Draw from deck')).toHaveCount(0)
  await button(bob, 'Draw from deck').click()
  await expect(hand(bob)).toContainText('Your hand · 11')
  await bob.page.screenshot({ path: test.info().outputPath('rummy.png') })
  await hand(bob).locator('button[aria-pressed]').first().click()
  await button(bob, /^Discard ./).click()
  await expect(hand(bob)).toContainText('Your hand · 10')
  // Take the discard. That same card can't go straight back.
  const take = button(host, /^Take /)
  const card = (await take.textContent())!.replace('Take ', '')
  await take.click()
  await expect(hand(host)).toContainText('Your hand · 11')
  await button(host, card).first().click()
  await expect(button(host, /^Discard /)).toBeDisabled()
  await host.page.reload()
  await messages(host.page).filter({ hasText: 'Rummy · Join the table' }).click()
  await expect(hand(host)).toContainText('Your hand · 11')
  await hand(host).locator(`button[aria-pressed]:not([aria-label="${card}"])`).first().click()
  await button(host, /^Discard ./).click()
  await expect(button(bob, 'Draw from deck')).toBeVisible()
  await expect(bob.page.getByRole('dialog')).toContainText('Alice · Discarded')
  // Someone stops playing, so the other ends it.
  await button(host, 'End game').click()
  await host.page.screenshot({ path: test.info().outputPath('end.png') })
  await button(host, 'End it').click()
  await expect(bob.page.getByRole('status').filter({ hasText: 'Alice ended the game' })).toBeVisible()
  await bob.page.screenshot({ path: test.info().outputPath('ended.png') })
  await expect(button(bob, 'Play again')).toBeVisible()
  // A game for three can't start with two, so say so first.
  await button(bob, 'All games').click()
  await bob.page.getByLabel('Search games').fill('palace')
  await button(bob, /^Palace/).click()
  await expect(bob.page.getByText('Palace needs 3 people')).toBeVisible()
  await bob.page.screenshot({ path: test.info().outputPath('short.png') })
  await button(bob, 'Play the computer').click()
  await bob.page.screenshot({ path: test.info().outputPath('palace.png') })
  await expect(bob.page.getByLabel('Your cards')).toBeVisible()
  await Promise.all(people.map(p => p.context.close()))
})

test('three people join and play all card tables, then resume after reload', async ({ browser }) => {
  const people = await Promise.all(['Alice', 'Bob', 'Carol'].map(name => person(browser, name)))
  const host = people[0]!
  const link = await createChat(host.page, 'Games night')
  await Promise.all(people.slice(1).map(p => openInvite(p, link)))
  const dialog = (p: typeof host) => p.page.getByRole('dialog')
  const action = (p: typeof host, name: string | RegExp) => dialog(p).getByRole('button', { name })
  for (const game of ['Palace', 'Presidents', 'Crazy Eights']) {
    await host.page.getByRole('button', { name: 'Games', exact: true }).click()
    await host.page.getByLabel('Search games').fill(game)
    await host.page.getByRole('region', { name: 'Games' }).getByRole('button', { name: new RegExp('^' + game + '\\s*\\d') }).click()
    await expect(action(host, 'Deal cards')).toBeDisabled()
    await Promise.all(people.slice(1).map(async p => {
      await messages(p.page).filter({ hasText: game + ' · Join the table' }).click()
      await action(p, 'Join table').click()
    }))
    await action(host, 'Deal cards').click()
    for (const p of people) {
      await expect(dialog(p).getByLabel('Your cards')).toBeVisible()
      await expect(dialog(p)).toContainText('Cards dealt')
    }
    const current = (await Promise.all(people.map(p => dialog(p).getByText('Your turn', { exact: true }).isVisible()))).indexOf(true)
    expect(current).toBeGreaterThanOrEqual(0)
    const player = people[current]!
    const hand = dialog(player).getByLabel('Your cards')
    const playable = hand.locator('button[aria-pressed]:enabled')
    if (await playable.count()) {
      await playable.first().click()
      await hand.getByRole('button', { name: /^(Play |[♣♦♥♠]$)/ }).first().click()
    } else await action(player, 'Draw one').click()
    for (const p of people) await expect(dialog(p)).not.toContainText('Cards dealt')
    const before = (await hand.textContent())!
    await player.page.reload()
    await messages(player.page).filter({ hasText: game + ' · Join the table' }).click()
    await expect(hand).toHaveText(before)
    for (const p of people) await action(p, 'Close').click()
  }
  await Promise.all(people.map(p => p.context.close()))
})
