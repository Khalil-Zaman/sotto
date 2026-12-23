import { provider } from '../../app/mailConfig'
import { useState } from 'react'
import { personIn, type RoomView } from '../../messaging/view'
import { displayMove } from '../../messaging/cards'
import { alerts } from '../alerts'
import { useController, useSnapshot } from '../context'
import { formatListTime } from '../format'
import { summary, useImports } from '../imports'
import type { ImportedChat } from '../../storage/imports'
import { navigate, requestInviteSheet } from '../router'
import { Avatar, Button, GroupAvatar, TopBar } from '../components/common'
import { ClockIcon, DoubleCheckIcon, GearIcon, LockIcon, PlusIcon } from '../components/icons'
import { NotificationPrompt } from '../components/Notifications'
import { MoveChats } from '../components/MoveChats'
import { NewChatSheet } from '../components/sheets'

export function HomeScreen({ embedded = false }: { embedded?: boolean }) {
  const snap = useSnapshot()
  const [newOpen, setNewOpen] = useState(false)
  const self = snap.self
  const imports = useImports()

  return (
    <div className="h-app relative flex flex-col bg-slate-50 dark:bg-ink-900">
      <TopBar>
        <h1 className="flex-1 px-3 text-xl font-bold tracking-tight text-slate-900 dark:text-white">Sotto</h1>
        <button
          type="button"
          onClick={() => navigate({ name: 'settings' })}
          className="mr-1 inline-flex h-11 items-center gap-2 rounded-full pr-1 pl-3 hover:bg-slate-900/5 dark:hover:bg-white/10"
          aria-label="Settings and profile"
        >
          {self && <Avatar emoji={self.profile.emoji} color={self.profile.color} size={32} />}
          <GearIcon size={20} className="text-slate-500" />
        </button>
      </TopBar>

      <main className="pl-safe pr-safe flex-1 overflow-y-auto" aria-label="Conversations">
        {!embedded && <Asks />}
        {snap.rooms.length === 0 ? (
          <><EmptyState onCreate={() => setNewOpen(true)} /><ImportedList chats={imports} /></>
        ) : (
          <>
          {!embedded && <NotificationPrompt />}
          <SoloLink />
          <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
            {snap.rooms.map((room) => (
              <ConversationRow key={room.id} room={room} pending={snap.status[room.id]?.pendingCount ?? 0} />
            ))}
          </ul>
          <ImportedList chats={imports} />
          <div className="h-24" />
          </>
        )}
      </main>

      {snap.rooms.length > 0 && (
        <div
          className={`pointer-events-none ${embedded ? 'absolute' : 'fixed'} right-0 bottom-0 left-0 flex justify-end p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]`}
        >
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="pointer-events-auto inline-flex h-14 items-center gap-2 rounded-2xl bg-brand-700 px-5 font-semibold text-white shadow-lg shadow-brand-900/20 transition hover:bg-brand-800 active:scale-95 dark:bg-brand-600"
          >
            <PlusIcon size={22} /> New chat
          </button>
        </div>
      )}

      {/* Mounted afresh, so it starts empty without clearing anything already pasted. */}
      {newOpen && <NewChatSheet
        open
        onClose={() => setNewOpen(false)}
        onCreated={(roomId) => {
          setNewOpen(false)
          requestInviteSheet(roomId)
          navigate({ name: 'chat', roomId })
        }}
      />}
    </div>
  )
}

/** Someone we know wants to add us to a chat. Joining connects us to the people in it, so ask first. */
function Asks() {
  const controller = useController()
  const { asks } = useSnapshot()
  const [busy, setBusy] = useState(false)
  return asks.map(ask => (
    <section key={ask.id} aria-label="Chat invitation" className="m-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-900/5 dark:bg-ink-800 dark:ring-white/5">
      <p className="mb-3 text-[15px] text-slate-800 dark:text-slate-100">
        <strong>{ask.from}</strong> wants to add you to {ask.title ? <strong>{ask.title}</strong> : 'another chat'}.
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => void controller.answer(ask.id, false)}>Not now</Button>
        <Button className="flex-1" disabled={busy} onClick={() => {
          setBusy(true)
          void controller.answer(ask.id, true).then(roomId => { if (roomId) navigate({ name: 'chat', roomId }) }).finally(() => setBusy(false))
        }}>Join</Button>
      </div>
    </section>
  ))
}

function ImportedList({ chats }: { chats: ImportedChat[] }) {
  if (!chats.length) return null
  return (
    <section aria-label="Imported chats">
      <h2 className="px-4 pt-5 pb-1 text-sm font-semibold text-slate-600 dark:text-slate-300">Imported from WhatsApp</h2>
      <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
        {chats.map(c => (
          <li key={c.id}>
            <button type="button" onClick={() => navigate({ name: 'imported', id: c.id })} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.03]">
              <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-slate-200 text-xl font-bold text-slate-700 dark:bg-ink-700 dark:text-slate-100">{[...c.title][0]}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-slate-900 dark:text-slate-50">{c.title}</span>
                <span className="block truncate text-sm text-slate-600 dark:text-slate-400">{c.count.toLocaleString()} messages · {summary(c.last)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function SoloLink() {
  return (
    <button type="button" onClick={() => navigate({ name: 'solo' })}
      className="flex w-full items-center gap-3 border-b border-slate-900/5 px-4 py-3 text-left hover:bg-slate-900/[0.03] dark:border-white/5 dark:hover:bg-white/[0.03]">
      <span aria-hidden className="grid size-12 place-items-center rounded-full bg-brand-100 text-2xl dark:bg-brand-800/40">🎮</span>
      <span>
        <span className="block font-semibold text-slate-900 dark:text-slate-50">Play the computer</span>
        <span className="block text-sm text-slate-500 dark:text-slate-400">Chess, cards and more, on your own</span>
      </span>
    </button>
  )
}

function ConversationRow({ room, pending }: { room: RoomView; pending: number }) {
  const others = room.members.filter((m) => !m.isSelf)
  const anyOnline = others.some((m) => m.online)
  const last = room.last
  const waiting = alerts(room)
  const quiet = room.out ? 'You’re no longer in this chat' : 'No messages yet. Share the invite link.'
  const lastSender = last && !last.mine ? personIn(room, last.from) : undefined
  return (
    <li>
      <button
        type="button"
        onClick={() => navigate({ name: 'chat', roomId: room.id })}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-900/[0.03] active:bg-slate-900/5 dark:hover:bg-white/[0.03]"
      >
        <span className="relative">
          <GroupAvatar members={others.length ? others : [{ emoji: '💬', color: '#0f766e' }]} />
          {anyOnline && (
            <span className="absolute right-0 bottom-0 h-3.5 w-3.5 rounded-full bg-emerald-500 ring-2 ring-slate-50 dark:ring-ink-900" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="flex-1 truncate text-[16px] font-semibold text-slate-900 dark:text-slate-50">
              {room.title}
            </span>
            {last && (
              <span className={`shrink-0 text-xs ${room.unread ? 'font-semibold text-brand-700 dark:text-brand-500' : 'text-slate-500'}`}>
                {formatListTime(last.ts)}
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span className="flex min-w-0 flex-1 items-center gap-1 truncate text-sm text-slate-500 dark:text-slate-400">
              {last?.mine && last.state === 'pending' && <ClockIcon size={14} className="shrink-0" />}
              {last?.mine && (last.state === 'delivered' || last.state === 'read') && (
                <DoubleCheckIcon size={16} className={`shrink-0 ${last.state === 'read' ? 'text-sky-500' : ''}`} />
              )}
              <span className="truncate">
                {last
                  ? `${last.mine ? 'You: ' : lastSender && others.length > 1 ? lastSender.name + ': ' : ''}${displayMove(last.text)}`
                  : quiet}
              </span>
            </span>
            {waiting.games > 0 && <span className="shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">🎮 {waiting.turns ? 'Your turn' : 'New game'}</span>}
            {waiting.snaps > 0 && <span className="shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">📷 New snap</span>}
            {room.unread > 0 && (
              <span
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-bold text-white"
                aria-label={`${room.unread} unread`}
              >
                {room.unread > 99 ? '99+' : room.unread}
              </span>
            )}
            {pending > 0 && room.unread === 0 && <span className="sr-only">{pending} awaiting peer confirmation</span>}
          </span>
        </span>
      </button>
    </li>
  )
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 pt-16 pb-10 text-center">
      <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-brand-100 text-4xl dark:bg-brand-800/30">
        👋
      </div>
      <h2 className="mb-2 text-2xl font-bold text-slate-900 dark:text-white">Your people, all in one place</h2>
      <p className="mb-8 text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
        Chat, play games and share photos with family and friends. Send them one link and they’re in.
        No sign-up.
      </p>
      <Button onClick={onCreate} className="w-full">
        <PlusIcon size={20} /> Start a chat
      </Button>
      <Button variant="secondary" className="mt-3 w-full" onClick={() => navigate({ name: 'solo' })}>Play a game on your own</Button>
      <Button variant="secondary" className="mt-3 w-full" onClick={() => navigate({ name: 'import' })}>Import a WhatsApp chat</Button>
      <div className="mt-3 w-full"><MoveChats /></div>
      <p className="mt-6 flex items-start gap-2 text-left text-xs text-slate-500 dark:text-slate-400">
        <LockIcon size={14} className="mt-0.5 shrink-0" />
        {provider
          ? 'Encrypted, so only people with the link can read it. Copies for people who are offline wait on outside relays for up to 7 days.'
          : 'Messages only travel when people are online. If everyone who has a message is offline, it waits until one of them opens the app.'}
      </p>
    </div>
  )
}
