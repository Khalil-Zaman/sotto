import { openDB, type DBSchema } from 'idb'
import type { ImportedMessage } from '../app/whatsapp'

/**
 * Chats brought in from other apps. They have their own database because they
 * are not Sotto messages: unsigned, read-only and never sent to anyone.
 */
export interface ImportedChat {
  id: string
  source: 'whatsapp'
  title: string
  people: string[]
  /** Which of them is the person using this device, or -1 if they never wrote in it. */
  me: number
  count: number
  last: ImportedMessage
}
interface ImportsDB extends DBSchema {
  chats: { key: string; value: ImportedChat }
  messages: { key: string; value: ImportedMessage[] }
  photos: { key: [string, string]; value: Blob }
  /** A file shared from another app, until the import screen opens it. */
  inbox: { key: string; value: File }
}

const open = () => openDB<ImportsDB>('sotto-imports', 1, {
  upgrade(db) {
    for (const name of ['chats', 'messages', 'photos', 'inbox'] as const) db.createObjectStore(name)
  },
})
async function use<T>(work: (db: Awaited<ReturnType<typeof open>>) => Promise<T>): Promise<T> {
  const db = await open()
  try { return await work(db) } finally { db.close() }
}
const every = (id: string) => IDBKeyRange.bound([id], [id, []])

export const importedChats = () => use(async db => (await db.getAll('chats')).sort((a, b) => b.last.ts - a.last.ts))
export const importedChat = (id: string) => use(async db => {
  const [chat, messages] = await Promise.all([db.get('chats', id), db.get('messages', id)])
  return chat && messages && { chat, messages }
})
export const importedPhoto = (id: string, name: string) => use(db => db.get('photos', [id, name]))

export const savePhoto = (id: string, name: string, photo: Blob) => use(db => db.put('photos', photo, [id, name]))
export const saveChat = (chat: ImportedChat, messages: ImportedMessage[]) => use(async db => {
  const tx = db.transaction(['chats', 'messages'], 'readwrite')
  await Promise.all([tx.objectStore('chats').put(chat, chat.id), tx.objectStore('messages').put(messages, chat.id), tx.done])
})
export const deleteImport = (id: string) => use(async db => {
  const tx = db.transaction(['chats', 'messages', 'photos'], 'readwrite')
  await Promise.all([tx.objectStore('chats').delete(id), tx.objectStore('messages').delete(id), tx.objectStore('photos').delete(every(id)), tx.done])
})

export const putShared = (file: File) => use(db => db.put('inbox', file, 'file'))
export const takeShared = () => use(async db => {
  const tx = db.transaction('inbox', 'readwrite')
  const file = await tx.store.get('file')
  await tx.store.clear()
  await tx.done
  return file
})
