import { useEffect, useState } from 'react'
import { fileKind, type ImportedMessage } from '../app/whatsapp'
import { importedChats, type ImportedChat } from '../storage/imports'

const changed = 'sotto-imports'
export const importsChanged = () => window.dispatchEvent(new Event(changed))

export function useImports() {
  const [chats, setChats] = useState<ImportedChat[]>([])
  useEffect(() => {
    let live = true
    const load = () => void importedChats().then(list => { if (live) setChats(list) }, () => undefined)
    load()
    window.addEventListener(changed, load)
    return () => { live = false; window.removeEventListener(changed, load) }
  }, [])
  return chats
}

const kinds = { photo: '📷 Photo', video: '🎬 Video', voice: '🎤 Voice note', file: '📎 File' }
/** What stands in for something the export left out. */
export function missing(m: ImportedMessage) {
  if (m.file) return kinds[fileKind(m.file)]
  // WhatsApp leaves some out without saying so.
  if (!m.text) return '💬 Message'
  if (/^<Media omitted>$/i.test(m.text)) return '📎 Photo, video or voice note'
  const left = /^(image|photo|video|audio|sticker|GIF|document) omitted$/i.exec(m.text)?.[1]?.toLowerCase()
  return left && (left === 'video' ? kinds.video : left === 'audio' ? kinds.voice : left === 'document' ? kinds.file : left === 'sticker' ? '🙂 Sticker' : kinds.photo)
}
export const summary = (m: ImportedMessage) => (m.file && m.text) || missing(m) || m.text
