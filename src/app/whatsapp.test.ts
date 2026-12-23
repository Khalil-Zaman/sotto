import { describe, expect, it } from 'vitest'
import { chatName, fileKind, parseWhatsApp } from './whatsapp'

const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s).getTime()

describe('WhatsApp exports', () => {
  it('reads Android files, with notices, long messages and attachments', () => {
    const chat = parseWhatsApp([
      '22/12/2026, 21:04 - Messages and calls are end-to-end encrypted. Only people in this chat can read them.',
      '22/12/2026, 21:05 - Sara: Salaam: how are you?',
      'second line',
      '',
      '12/01/2026 is not a new message',
      '22/12/2026, 21:06 - Omar Khan: IMG-20261222-WA0001.jpg (file attached)',
      'Look at this',
      '22/12/2026, 21:07 - Omar Khan: <Media omitted>',
      '22/12/2026, 21:08 - Sara changed the subject to "Eid: plans"',
      '23/12/2026, 00:09 - Sara: Late one <This message was edited>',
      '',
    ].join('\r\n'))!
    expect(chat.people).toEqual(['Sara', 'Omar Khan'])
    expect(chat.messages).toEqual([
      { ts: at(2026, 12, 22, 21, 4), text: 'Messages and calls are end-to-end encrypted. Only people in this chat can read them.' },
      { ts: at(2026, 12, 22, 21, 5), from: 0, text: 'Salaam: how are you?\nsecond line\n\n12/01/2026 is not a new message' },
      { ts: at(2026, 12, 22, 21, 6), from: 1, text: 'Look at this', file: 'IMG-20261222-WA0001.jpg' },
      { ts: at(2026, 12, 22, 21, 7), from: 1, text: '<Media omitted>' },
      { ts: at(2026, 12, 22, 21, 8), text: 'Sara changed the subject to "Eid: plans"' },
      { ts: at(2026, 12, 23, 0, 9), from: 0, text: 'Late one' },
    ])
  })

  it('reads iPhone files with their hidden marks', () => {
    const chat = parseWhatsApp([
      '\ufeff[12/22/26, 9:04:11\u202fPM] Sara: \u200eMessages and calls are end-to-end encrypted.',
      '[12/22/26, 9:05:00\u202fPM] Sara: Hi',
      '\u200e[12/22/26, 12:05:30\u202fAM] ~\u202fOmar: \u200e<attached: 00000003-PHOTO-2026-12-22-21-05-30.jpg>',
      '[12/22/26, 9:06:00\u202fPM] Sara: \u200eimage omitted',
    ].join('\n'))!
    expect(chat.people).toEqual(['Sara', '~ Omar'])
    expect(chat.messages[0]).toEqual({ ts: at(2026, 12, 22, 21, 4, 11), text: 'Messages and calls are end-to-end encrypted.' })
    expect(chat.messages[2]).toEqual({ ts: at(2026, 12, 22, 0, 5, 30), from: 1, text: '', file: '00000003-PHOTO-2026-12-22-21-05-30.jpg' })
    expect(chat.messages[3]!.text).toBe('image omitted')
  })

  it.each([
    ['31.12.26, 21:04 - A: x', at(2026, 12, 31, 21, 4)],
    ['2026-12-31, 21:04 - A: x', at(2026, 12, 31, 21, 4)],
    ['31/12/2026, 9:04 pm - A: x', at(2026, 12, 31, 21, 4)],
    ['31/12/2026, 12:04 a.m. - A: x', at(2026, 12, 31, 0, 4)],
    ['12/31/26, 21:04 - A: x', at(2026, 12, 31, 21, 4)],
    ['[31.12.26, 21:04:05] A: x', at(2026, 12, 31, 21, 4, 5)],
    ['31/12/2026 à 21:04 - A: x', at(2026, 12, 31, 21, 4)],
    ['2026. 12. 31. 21:04 - A: x', at(2026, 12, 31, 21, 4)],
    ['2026/12/31 下午9:04 - A: x', at(2026, 12, 31, 21, 4)],
    ['2026. 12. 31. 오전 9:04 - A: x', at(2026, 12, 31, 9, 4)],
    ['٣١/١٢/٢٠٢٦، ٩:٠٤ م - A: x', at(2026, 12, 31, 21, 4)],
  ])('understands %s', (line, ts) => expect(parseWhatsApp(line)!.messages[0]!.ts).toBe(ts))

  it('works out whether the day or the month comes first', () => {
    const lines = (dates: string[]) => dates.map(d => d + ', 10:00 - A: x').join('\n')
    const first = (dates: string[], us = false) => parseWhatsApp(lines(dates), us)!.messages[0]!.ts
    expect(first(['01/02/2026', '05/02/2026', '03/03/2026'], true)).toBe(at(2026, 2, 1, 10)) // months in order only one way
    expect(first(['01/02/2026', '01/05/2026', '02/03/2026'])).toBe(at(2026, 1, 2, 10))
    expect(first(['01/02/2026'])).toBe(at(2026, 2, 1, 10))
    expect(first(['01/02/2026'], true)).toBe(at(2026, 1, 2, 10))
  })

  it('keeps ordinary messages that look like attachments', () => {
    const say = (text: string) => parseWhatsApp('22/12/2026, 21:04 - A: ' + text)!.messages[0]
    for (const text of ['Meet at 5.30 (if you can)', 'It costs £4.50 (each one)', 'try node.js (the runtime)', 'see notes.pdf (second page)', 'I wrote <reply: a.txt>'])
      expect(say(text)).toMatchObject({ text })
    for (const text of ['Meet at 5.30 (if you can)', 'I wrote <reply: a.txt>']) expect(say(text)).not.toHaveProperty('file')
    expect(say('Report (1).pdf (file attached)')).toMatchObject({ file: 'Report (1).pdf', text: '' })
    expect(say('\u200eplan.pdf (ملف مرفق)')).toMatchObject({ file: 'plan.pdf' })
    expect(say('IMG-20261222-WA0001.jpg (bifogad fil)')).toMatchObject({ file: 'IMG-20261222-WA0001.jpg' })
  })

  it('treats pasted messages as part of the message they are in', () => {
    const chat = parseWhatsApp(['12/3/26, 10:00 - A: look', '[22/12/2025, 21:04:11] Bob: hi', '12/5/26, 10:00 - B: ok', '22/12/25, 10:00 - Zed: same style', '12/6/26, 10:00 - A: bye'].join('\n'), true)!
    expect(chat.people).toEqual(['A', 'B'])
    expect(chat.messages.map(m => m.ts)).toEqual([at(2026, 12, 3, 10), at(2026, 12, 5, 10), at(2026, 12, 6, 10)])
    expect(chat.messages[1]!.text).toBe('ok\n22/12/25, 10:00 - Zed: same style')
  })

  it('tells notices from people', () => {
    const chat = parseWhatsApp(['[22/12/2026, 10:00:00] Family: \u200eDad created this group', '[22/12/2026, 10:00:01] Family: \u200eDad added you', '[22/12/2026, 10:01:00] Dad: Hello', '[22/12/2026, 10:02:00] Mum: \u200eThis message was deleted.', '[22/12/2026, 10:03:00] Added Value Ltd: Offer'].join('\n'))!
    expect(chat.people).toEqual(['Dad', 'Mum', 'Added Value Ltd'])
    expect(chat.messages.map(m => m.from)).toEqual([undefined, undefined, 0, 1, 2])
  })

  it('keeps the clock right when it changes', () => {
    for (const [line, ts] of [['28/03/2027, 21:04 - A: x', at(2027, 3, 28, 21, 4)], ['25/10/2026, 21:04 - A: x', at(2026, 10, 25, 21, 4)]] as const)
      expect(parseWhatsApp(line)!.messages[0]!.ts).toBe(ts)
  })

  it('refuses other files', () => {
    for (const text of ['', 'hello', '{"a":1}', '22/12/2026, 21:04 - Nobody spoke']) expect(parseWhatsApp(text)).toBeUndefined()
  })

  it('stays quick on long and hostile files', () => {
    const many = Array.from({ length: 40_000 }, (_, i) => `22/12/2026, 21:04 - P${i % 5}: message ${i}`).join('\n')
    expect(parseWhatsApp(many)!.messages).toHaveLength(40_000)
    const nasty = '22/12/2026, 21:04 - A: ' + '<'.repeat(50_000) + '\n' + 'a.b '.repeat(50_000)
    expect(parseWhatsApp(nasty)!.messages).toHaveLength(1)
    expect(parseWhatsApp('22/12/2026, 21:04 - A: x' + ' '.repeat(100_000) + 'y>')!.messages).toHaveLength(1)
    expect(parseWhatsApp('22/12/2026, 21:04 - A: ' + 'a.b ('.repeat(20_000))!.messages).toHaveLength(1)
  }, 5000)

  it('names chats and files', () => {
    expect(chatName('WhatsApp Chat with Sara (work).txt')).toBe('Sara (work)')
    expect(chatName('WhatsApp Chat with Sara (1).txt')).toBe('Sara')
    expect(chatName('WhatsApp Chat - Family 🎉.zip')).toBe('Family 🎉')
    expect(chatName('_chat.txt')).toBeUndefined()
    expect(['a.JPG', 'a.mp4', 'a.opus', 'a.pdf'].map(fileKind)).toEqual(['photo', 'video', 'voice', 'file'])
  })
})
