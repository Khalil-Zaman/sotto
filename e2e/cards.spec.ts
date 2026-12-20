import { expect, test } from '@playwright/test'
import { createChat, messages, openInvite, person } from './helpers'

test('three people join and play all card tables, then resume after reload', async ({ browser }) => {
  const people = await Promise.all(['Alice', 'Bob', 'Carol'].map(name => person(browser, name)))
  const host = people[0]!
  const link = await createChat(host.page, 'Games night')
  await Promise.all(people.slice(1).map(p => openInvite(p, link)))
  const dialog = (p: typeof host) => p.page.getByRole('dialog')
  const action = (p: typeof host, name: string | RegExp) => dialog(p).getByRole('button', { name })
  for (const game of ['Shithead', 'Presidents', 'Crazy Eights']) {
    await host.page.getByRole('button', { name: 'Games', exact: true }).click()
    await action(host, new RegExp(game + '.*Start')).click()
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
