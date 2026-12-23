import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { deleteImport, importedChat, importedChats, importedPhoto, putShared, takeShared } from '../storage/imports'
import { zip } from '../test/zip'
import { merge, openExport, saveExport } from './importChat'
import { unzip, zipEntries } from './unzip'

const text = ['22/12/2026, 21:04 - Sara: Hi', '22/12/2026, 21:05 - Omar: a.jpg (file attached)', '22/12/2026, 21:06 - Omar: b.mp4 (file attached)'].join('\n')
const file = (parts: BlobPart, name: string) => new File([parts], name)

it('reads a zip with photos, saves it here and deletes it again', async () => {
  for (const store of [false, true]) {
    const x = await openExport(file(zip({ 'WhatsApp Chat with Sara.txt': text, 'a.jpg': 'photo!', 'b.mp4': 'video', 'c.jpg': 'not mentioned' }, { store }), 'export.zip'))
    expect(x).toMatchObject({ title: 'Sara', me: 1, people: ['Sara', 'Omar'] })
    expect(x.photos.map(p => p.name)).toEqual(['a.jpg'])
    const { chat: { id } } = await saveExport(x, x.me!)
    expect(await importedChats()).toHaveLength(1)
    expect((await importedChat(id))!.messages).toHaveLength(3)
    expect(await (await importedPhoto(id, 'a.jpg'))!.text()).toBe('photo!')
    await deleteImport(id)
    expect(await importedChats()).toEqual([])
    expect(await importedPhoto(id, 'a.jpg')).toBeUndefined()
  }
})

const lines = (people: string[], ...list: [ts: number, from: number, text: string, file?: string][]) =>
  ({ people, messages: list.map(([ts, from, text, file]) => ({ ts, from, text, ...(file ? { file } : {}) })) })

it('adds a later export to the earlier copy without losing anything', async () => {
  const { chat: first } = await saveExport(await openExport(file(text, 'WhatsApp Chat with Sara.txt')), 1)
  const later = '22/12/2026, 21:05 - Omar: a.jpg (file attached)\n23/12/2026, 09:00 - Sara: New\n23/12/2026, 09:01 - Mum: Hello'
  const x = await openExport(file(later, 'WhatsApp Chat with Sara.txt'))
  expect(x.existing?.id).toBe(first.id) // even with someone new in it
  const { chat } = await saveExport(x, 0, x.existing)
  const saved = (await importedChat(chat.id))!
  expect(chat.id).toBe(first.id)
  expect(saved.messages.map(m => [chat.people[m.from!], m.text])).toEqual([['Sara', 'Hi'], ['Omar', ''], ['Sara', 'New'], ['Mum', 'Hello']])
  const other = await openExport(file('01/01/2026, 10:00 - Zed: Other', 'WhatsApp Chat with Sara.txt'))
  expect(other.existing).toBeUndefined()
})

it('merges older, partial and media-free exports', () => {
  const old = lines(['A', 'B'], [1, 0, 'one'], [2, 1, 'two'], [2, 1, 'three'], [3, 0, '', 'p.jpg'], [5, 1, 'five'])
  expect(merge(old, lines(['B', 'A'], [2, 0, 'three'], [3, 1, '<Media omitted>'], [4, 0, 'four'])))
    .toEqual(lines(['B', 'A'], [1, 1, 'one'], [2, 0, 'two'], [2, 0, 'three'], [3, 1, '', 'p.jpg'], [4, 0, 'four'], [5, 0, 'five']))
  expect(merge(old, old)).toEqual(old)
  expect(merge(old, lines(['A', 'B'], [1, 0, 'one'], [2, 1, 'two']))).toEqual(old) // an older, shorter file
})

it('only guesses who you are when it is clear', async () => {
  const me = async (name: string, mine = '') => (await openExport(file(text, name), mine)).me
  expect(await me('WhatsApp Chat with Sara.txt')).toBe(1)
  expect(await me('WhatsApp Chat with Sara Smith.txt')).toBeUndefined()
  expect(await me('WhatsApp Chat - Family.txt')).toBeUndefined()
  expect(await me('WhatsApp Chat - Family.txt', 'sara')).toBe(0)
})

it('keeps the chat when a photo is damaged', async () => {
  const data = zip({ '_chat.txt': '22/12/2026, 21:05 - Omar: a.jpg (file attached)\n22/12/2026, 21:05 - Omar: b.jpg (file attached)', 'a.jpg': 'x'.repeat(99), 'b.jpg': 'fine' })
  data.fill(0xff, data.indexOf('a.jpg', 100) + 5, data.indexOf('a.jpg', 100) + 9)
  const { chat, lost } = await saveExport(await openExport(file(data, 'x.zip')), 0)
  expect(lost).toBe(1)
  expect(await (await importedPhoto(chat.id, 'b.jpg'))!.text()).toBe('fine')
})

it('refuses damaged, oversized and unrelated files', async () => {
  const good = zip({ '_chat.txt': text })
  await expect(openExport(file(good.subarray(0, 60), 'x.zip'))).rejects.toThrow('damaged')
  await expect(openExport(file(zip({ 'a.jpg': 'x' }), 'x.zip'))).rejects.toThrow('no chat')
  await expect(openExport(file('shopping list', 'x.txt'))).rejects.toThrow('doesn’t look like')
  const bomb = new Blob([zip({ '_chat.txt': 'a'.repeat(5000) }, { claim: 10 })])
  await expect(unzip(bomb, (await zipEntries(bomb))[0]!, 1000)).rejects.toThrow('too big')
})

it('hands a shared file over once', async () => {
  await putShared(file(text, 'WhatsApp Chat with Sara.txt'))
  expect((await takeShared())?.size).toBe(text.length)
  expect(await takeShared()).toBeUndefined()
})
