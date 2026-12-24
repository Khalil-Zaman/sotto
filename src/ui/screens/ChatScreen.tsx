import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SnapPage } from '../components/Snaps'
import { snapOver } from '../../messaging/drawing'
import { Asks } from '../components/Asks'
import { NotificationPrompt } from '../components/Notifications'
import { EmojiPicker } from '../components/EmojiPicker'
import { alerts } from '../alerts'
import { quotable, Reactions, SnapCard, snapQuote } from '../components/SnapCard'
import { SwipeReply } from '../components/SwipeReply'
import { botName } from '../../messaging/ludo'
import { displayMove } from '../../messaging/cards'
import { gameStatus, type RoomGame } from '../../messaging/games'
import type { EngineStatus } from '../../messaging/engine'
import type { Snap } from '../../messaging/media'
import type { AdminNote } from '../../messaging/admin'
import type { MemberView, MessageView, RoomView } from '../../messaging/view'
import { LIMITS } from '../../protocol/schema'
import { useController, useSnapshot } from '../context'
import { formatDayHeader, formatTime, linkify, sameDay } from '../format'
import { clearInviteRequest, goBack, hasInviteRequest, navigate } from '../router'
import { Avatar, Button, GroupAvatar, IconButton, Sheet, Spinner, TopBar } from '../components/common'
import {
  BackIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  CopyIcon,
  DoubleCheckIcon,
  InfoIcon,
  ReplyIcon,
  SendIcon,
  ShareIcon,
} from '../components/icons'
import { InviteSheet } from '../components/sheets'

const Snaps = lazy(() => import('../components/Snaps').then(m => ({ default: m.Snaps })))
const Games = lazy(() => import('../components/Games').then(m => ({ default: m.Games })))

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

/** What a reply is to. */
type Quote = Pick<MessageView, 'id' | 'from' | 'mine' | 'text'>

export function ChatScreen({ roomId }: { roomId: string }) {
  const snap = useSnapshot()
  const controller = useController()
  const room = snap.rooms.find((r) => r.id === roomId)
  const status = snap.status[roomId]
  const [inviteOpen, setInviteOpen] = useState(() => hasInviteRequest(roomId))
  useEffect(() => () => clearInviteRequest(roomId), [roomId]) // on leaving, so a reload keeps it
  const [replyTo, setReplyTo] = useState<Quote | null>(null)
  const reply = (m: Quote) => {
    setReplyTo(m)
    document.getElementById('composer-input')?.focus()
  }
  const [selected, setSelected] = useState<MessageView | null>(null)
  const [infoFor, setInfoFor] = useState<MessageView | null>(null)

  const [game, setGame] = useState<string | null>(null)
  const [page, setPage] = useState<SnapPage | null>(null)
  // Closing a game or snap returns to the tab it was opened from.
  const [tab, setTab] = useState<'chat' | 'games' | 'snaps'>('chat')
  const show = useCallback((to: 'chat' | 'games' | 'snaps') => {
    setTab(to)
    setGame(to === 'games' ? '' : null)
    setPage(to === 'snaps' ? { list: true } : null)
  }, [])
  const openGame = (id: string | null) => {
    if (id === null) return show(tab)
    if (!id) return show('games')
    setPage(null)
    setGame(id)
  }
  const openPage = (to: SnapPage | null) => {
    if (!to) return show(tab)
    if (!('create' in to) && !('id' in to)) return show('snaps')
    setGame(null)
    setPage(to)
  }
  // A tapped notification is about a message.
  useEffect(() => {
    const open = (e: Event) => { if ((e as CustomEvent).detail === roomId) show('chat') }
    window.addEventListener('sotto-open', open)
    return () => window.removeEventListener('sotto-open', open)
  }, [roomId, show])
  const covered = game !== null || page !== null
  const engine = controller.engine(roomId)
  const membersByPub = useMemo(() => new Map([...(room?.former ?? []), ...(room?.members ?? [])].map((m) => [m.pub, m])), [room?.members, room?.former])

  // Mark as read while the chat is on screen and the tab is visible.
  const unread = room?.unread ?? 0
  const lastId = room?.last?.id
  useEffect(() => {
    if (covered || !engine || document.visibilityState !== 'visible') return
    void engine.markRead()
    controller.clearNotifications(roomId)
  }, [engine, controller, roomId, unread, lastId, covered])
  useEffect(() => {
    if (covered) return
    const onVis = () => {
      if (document.visibilityState !== 'visible') return
      void engine?.markRead()
      controller.clearNotifications(roomId)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [engine, controller, roomId, covered])

  if (!room || !engine) {
    return (
      <div className="h-app flex flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center dark:bg-ink-900">
        <p className="text-slate-600 dark:text-slate-300">This chat isn't on this device.</p>
        <Button onClick={() => navigate({ name: 'home' }, { replace: true })}>Go to chats</Button>
      </div>
    )
  }

  const others = [...room.members, ...(room.out ? room.former : [])].filter((m) => !m.isSelf)
  const { rounds, byMessage } = room
  const waiting = alerts(room)
  // Lists take the conversation's place. Games and photos open over it.
  const listing = tab !== 'chat'
  const viewSnap = (id: string) => openPage({ id })

  return (
    <div className="h-app flex flex-col bg-slate-50 dark:bg-ink-900">
      <TopBar>
        <IconButton label="Back to chats" onClick={() => goBack()}>
          <BackIcon />
        </IconButton>
        <button
          type="button"
          onClick={() => navigate({ name: 'info', roomId })}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-1 text-left hover:bg-slate-900/5 dark:hover:bg-white/5"
          aria-label="Chat details"
        >
          <GroupAvatar members={others.length ? others : [{ emoji: '💬', color: '#0f766e' }]} size={40} />
          <span className="min-w-0">
            <span className="block truncate text-[16px] leading-tight font-semibold text-slate-900 dark:text-white" data-testid="chat-title">
              {room.title}
            </span>
            <StatusLine mailbox={controller.mailboxStatus(roomId)} room={room} status={status} />
          </span>
        </button>
        {!room.out && (!room.locked || room.admin) && <IconButton label="Add people" onClick={() => setInviteOpen(true)}>
          <ShareIcon size={20} />
        </IconButton>}
      </TopBar>
      {!room.out && <nav aria-label="Chat sections" className="room-nav">
        <button aria-label="Chat" aria-describedby="new-chat" aria-current={tab === 'chat' ? 'page' : undefined} onClick={() => show('chat')}>Chat
          {tab !== 'chat' && room.unread > 0 && <span id="new-chat" title="Unread">{room.unread}</span>}
        </button>
        <button aria-label="Games" aria-describedby="new-games" aria-current={tab === 'games' ? 'page' : undefined} onClick={() => show('games')}>Games
          {waiting.games > 0 && <span id="new-games" title="Waiting for you">{waiting.games}</span>}
        </button>
        <button aria-label="Snaps" aria-describedby="new-snaps" aria-current={tab === 'snaps' ? 'page' : undefined} onClick={() => show('snaps')}>Snaps
          {waiting.snaps > 0 && <span id="new-snaps" title="Unopened">{waiting.snaps}</span>}
        </button>
      </nav>}
      {!room.out && <NotificationPrompt compact />}
      {/* Wide screens show it in the list beside this. */}
      <div className="bg-slate-50 lg:hidden dark:bg-ink-900"><Asks via={roomId} /></div>
      {game !== null && !room.out && (
        <Suspense fallback={<Spinner />}>
          <Games room={room} engine={engine} rounds={rounds} active={game} select={openGame} view={viewSnap}
            create={create => openPage({ create })} />
        </Suspense>
      )}
      {page && !room.out && <Suspense fallback={<Spinner />}>
        <Snaps room={room} engine={engine} page={page} select={openPage} />
      </Suspense>}
      <div className={listing ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
      <MessageList
        gameMessages={byMessage}
        onSnap={viewSnap}
        room={room}
        membersByPub={membersByPub}
        onSelect={m => {
          if (room.out) return
          const round = byMessage.get(m.id)
          if (round) setGame(round.id)
          else setSelected(m)
        }}
        onReply={reply}
        onReact={(m, emoji, on) => { if (!room.out) void engine.react(m.id, emoji, on) }}
        empty={<EmptyChat room={room} status={status} onInvite={() => setInviteOpen(true)} />}
      />

      {status?.recovering && <p role="status" className="border-t border-slate-900/5 bg-amber-50 px-4 py-2.5 text-center text-sm text-amber-900 dark:border-white/5 dark:bg-amber-500/10 dark:text-amber-200">
        {engine.getRoom().handoverAt ? 'Getting your recent messages. You can send in a moment.' : 'Identity restored. You can send once another member is online.'}
      </p>}
      {room.out ? <p role="status" className="border-t border-slate-900/5 bg-white px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-slate-600 dark:border-white/5 dark:bg-ink-800 dark:text-slate-300">
        You’re no longer in this chat. An admin can add you again or send you a new link.
      </p> : <Composer
        disabled={status?.recovering ?? false}
        onCamera={() => { setPage({ create: 'keep', replyTo: replyTo?.id }); setReplyTo(null) }}
        roomId={roomId}
        replyTo={replyTo}
        membersByPub={membersByPub}
        onCancelReply={() => setReplyTo(null)}
        onSend={async (text) => {
          await engine.sendChat(text, replyTo?.id)
          setReplyTo(null)
        }}
        onTyping={(on) => engine.setTyping(on)}
      />}
      </div>

      <MessageActions
        message={selected}
        onClose={() => setSelected(null)}
        onReply={(m) => {
          setSelected(null)
          reply(m)
        }}
        onReact={(m, emoji) => {
          const already = m.reactions.find((r) => r.emoji === emoji)?.mine ?? false
          void engine.react(m.id, emoji, !already)
          setSelected(null)
        }}
        onInfo={(m) => {
          setInfoFor(m)
          setSelected(null)
        }}
      />
      <MessageInfo message={infoFor} members={room.members} onClose={() => setInfoFor(null)} />
      <InviteSheet roomId={roomId} open={inviteOpen} onClose={() => { clearInviteRequest(roomId); setInviteOpen(false) }} />
    </div>
  )
}

function StatusLine({ room, status, mailbox }: { mailbox?: string; room: RoomView; status: EngineStatus | undefined }) {
  const names = (pubs: string[]) =>
    pubs.map((p) => room.members.find((m) => m.pub === p)?.name ?? 'Someone').join(', ')
  if (room.out) return null
  let text: string
  let tone = 'text-slate-500 dark:text-slate-400'
  const typing = status?.online.filter((p) => p.typing).map((p) => p.pub) ?? []
  const online = status?.online.map((p) => p.pub) ?? []
  if (typing.length) {
    text = `${names(typing)} ${typing.length > 1 ? 'are' : 'is'} typing…`
    tone = 'text-brand-700 dark:text-brand-500'
  } else if (status?.syncing) {
    text = 'Syncing missing messages…'
    tone = 'text-brand-700 dark:text-brand-500'
  } else if (!status?.joined) {
    text = 'Connecting…'
  } else if (online.length) {
    text = room.members.length > 2 ? `${names(online)} online` : 'online'
    tone = 'text-emerald-600 dark:text-emerald-400'
  } else {
    text = mailbox ? (mailbox === 'Connected' ? 'Offline delivery on' : mailbox) : 'Nobody else online'
  }
  return (
    <span className={`block truncate text-xs ${tone}`} data-testid="chat-status" aria-live="polite">
      {text}
    </span>
  )
}

function EmptyChat({ room, status, onInvite }: { room: RoomView; status?: EngineStatus; onInvite: () => void }) {
  const alone = room.members.length <= 1
  if (room.out) return null
  return (
    <div className="mx-auto my-auto flex max-w-xs flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 text-4xl">{alone ? '👋' : '✨'}</div>
      <p className="mb-1 font-semibold text-slate-800 dark:text-slate-100">
        {alone ? 'Invite someone to start' : 'Say hello'}
      </p>
      <p className="mb-5 text-sm text-slate-500 dark:text-slate-400">
        {alone
          ? 'Share the invite link so others can join.'
          : status?.online.length
            ? 'Messages are end-to-end encrypted.'
            : 'Nobody else is online right now. Check delivery info on a message for its status.'}
      </p>
      {alone && (
        <Button onClick={onInvite}>
          <ShareIcon size={18} /> Add people
        </Button>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ messages

function MessageList({
  gameMessages,
  onSnap,
  room,
  membersByPub,
  onReply,
  onSelect,
  onReact,
  empty,
}: {
  room: RoomView
  gameMessages: Map<string, RoomGame>
  onSnap: (id: string) => void
  membersByPub: Map<string, MemberView>
  onReply: (m: Quote) => void
  onSelect: (m: MessageView) => void
  onReact: (m: { id: string }, emoji: string, on: boolean) => void
  empty: React.ReactNode
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const items = useMemo(() => [...room.messages, ...room.snaps, ...room.adminNotes].sort((a, b) => a.lamport - b.lamport || a.ts - b.ts),
    [room.messages, room.snaps, room.adminNotes])
  const count = items.length
  const selfPub = room.members.find(m => m.isSelf)!.pub
  const nameOf = (pub: string) => pub === selfPub ? 'You' : membersByPub.get(pub)?.name ?? 'Someone'
  const isGroup = room.members.length > 2 || room.former.length > 0

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [count, items])

  // Photos finish loading and the emoji panel opens after the scroll above.
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight })
    observer.observe(el)
    if (content.current) observer.observe(content.current)
    return () => observer.disconnect()
  }, [count === 0])

  const onScroll = useCallback(() => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }, [])

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      className="chat-wallpaper pl-safe pr-safe flex flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain"
      role="log"
      aria-label="Messages"
    >
      {count === 0 ? (
        empty
      ) : (
        <div ref={content} className="mx-auto mt-auto w-full max-w-3xl px-3 py-4">
          <p className="mx-auto mb-4 max-w-xs rounded-lg bg-amber-100/80 px-3 py-1.5 text-center text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            🔒 End-to-end encrypted. {room.locked ? 'Only admins can add people.' : 'Anyone with the invite can join.'}
          </p>
          {items.map((m, i) => {
            const prev = items[i - 1]
            const next = items[i + 1]
            const game = gameMessages.get(m.id)
            const newDay = !prev || !sameDay(prev.ts, m.ts)
            const firstOfRun = newDay || prev?.from !== m.from || 'kind' in prev
            const lastOfRun = !next || next.from !== m.from || 'kind' in next || !sameDay(next.ts, m.ts)
            return (
              <Fragment key={m.id}>
                {newDay && (
                  <div className="my-3 flex justify-center">
                    <span className="rounded-lg bg-white/90 px-3 py-1 text-xs font-medium text-slate-600 shadow-sm dark:bg-ink-700 dark:text-slate-300">
                      {formatDayHeader(m.ts)}
                    </span>
                  </div>
                )}
                {'kind' in m ? (
                  <p className="mx-auto my-2 max-w-xs text-center text-xs text-slate-600 dark:text-slate-400" data-testid="admin-note">{noteText(m, nameOf)}</p>
                ) : 'parts' in m ? (
                  <SnapCard snap={m} self={selfPub} name={nameOf} showName={isGroup && firstOfRun} over={snapOver(m, room.notes.get(m.id))}
                    onReply={quotable(m) ? () => onReply({ id: m.id, from: m.from, mine: m.from === selfPub, text: snapQuote(m) }) : undefined}
                    replies={m.mode === 'hunt' ? room.snaps.filter(x => x.replyTo === m.id && x.from !== m.from).length : room.notes.get(m.id)?.filter(n => n.from !== m.from).length}
                    open={() => onSnap(m.id)} onReact={(emoji, on) => onReact(m, emoji, on)} />
                ) : <Bubble
                  game={game}
                  m={m}
                  sender={membersByPub.get(m.from)}
                  showName={isGroup && !m.mine && firstOfRun}
                  tail={lastOfRun}
                  membersByPub={membersByPub}
                  quotedSnap={m.replyTo && !m.replyTo.from ? room.snaps.find(s => s.id === m.replyTo!.id && quotable(s)) : undefined}
                  onReply={onReply}
                  onSelect={onSelect}
                  onReact={onReact}
                />}
              </Fragment>
            )
          })}
        </div>
      )}
    </div>
  )
}

function noteText(n: AdminNote, nameOf: (pub: string) => string) {
  const by = nameOf(n.from)
  const known = n.who ? nameOf(n.who) : ''
  const who = known === 'Someone' ? n.name ?? known : known === 'You' ? 'you' : known
  switch (n.kind) {
    case 'removed': return `${by} removed ${who}`
    case 'added': return `${by} added ${who}`
    case 'admin': return `${by} made ${who} an admin`
    case 'unadmin': return `${by} removed ${who} as an admin`
    case 'locked': return `${by} locked the chat. Old invite links no longer work.`
    case 'unlocked': return `${by} unlocked the chat`
  }
}

function Bubble({
  game,
  m,
  sender,
  showName,
  tail,
  membersByPub,
  quotedSnap,
  onReply,
  onSelect,
  onReact,
}: {
  m: MessageView
  quotedSnap?: Snap
  onReply: (m: Quote) => void
  game?: RoomGame
  sender: MemberView | undefined
  showName: boolean
  tail: boolean
  membersByPub: Map<string, MemberView>
  onSelect: (m: MessageView) => void
  onReact: (m: { id: string }, emoji: string, on: boolean) => void
}) {
  const press = useRef<ReturnType<typeof setTimeout> | null>(null)
  const quoted = game ? undefined : quotedSnap ? { from: quotedSnap.from, text: snapQuote(quotedSnap) } : m.replyTo
  const quotedSender = quoted?.from ? membersByPub.get(quoted.from) : undefined
  return (
    <SwipeReply className={`flex ${m.mine ? 'justify-end' : 'justify-start'} ${tail ? 'mb-2' : 'mb-0.5'}`} data-testid="message"
      onReply={game ? undefined : () => onReply(m)}>
      <div className={`flex max-w-[85%] flex-col sm:max-w-[70%] ${m.mine ? 'items-end' : 'items-start'}`}>
        <button
          type="button"
          onClick={() => onSelect(m)}
          onContextMenu={(e) => {
            e.preventDefault()
            onSelect(m)
          }}
          onTouchStart={() => {
            press.current = setTimeout(() => onSelect(m), 450)
          }}
          onTouchEnd={() => press.current && clearTimeout(press.current)}
          onTouchMove={() => press.current && clearTimeout(press.current)}
          className={`relative rounded-2xl px-3 pt-1.5 pb-1 text-left shadow-sm transition active:brightness-95 ${
            m.mine
              ? `bg-brand-100 text-slate-900 dark:bg-brand-800 dark:text-white ${tail ? 'rounded-br-md' : ''}`
              : `bg-white text-slate-900 dark:bg-ink-700 dark:text-slate-100 ${tail ? 'rounded-bl-md' : ''}`
          }`}
        >
          {showName && sender && (
            <span className="block text-[13px] font-semibold dark:brightness-150" style={{ color: sender.color }}>
              {sender.name}
              {sender.nameClash && <span className="ml-1 font-normal text-slate-400">· check identity</span>}
            </span>
          )}
          {quoted && (
            <span className="my-1 block rounded-lg border-l-4 border-brand-600 bg-slate-900/5 px-2 py-1 text-[13px] dark:bg-white/5">
              <span className="block font-semibold text-brand-700 dark:text-brand-500">
                {quotedSender ? (quotedSender.isSelf ? 'You' : quotedSender.name) : 'Message'}
              </span>
              <span className="line-clamp-2 text-slate-600 dark:text-slate-300">
                {quoted.text ?? 'Original message not available on this device'}
              </span>
            </span>
          )}
          {game && (
            <span className="block text-xs font-semibold text-brand-700 dark:text-brand-100">
              🎮 {gameStatus(game, [...membersByPub.values()].find(m => m.isSelf)!.pub, pub => botName(pub) ?? membersByPub.get(pub)?.name ?? 'Someone')}
            </span>
          )}
          <span className="text-[15.5px] leading-snug break-words whitespace-pre-wrap" data-testid="message-text">
            {linkify(displayMove(m.text)).map((part, i) =>
              part.href ? (
                <a
                  key={i}
                  href={part.href}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="text-sky-700 underline dark:text-sky-300"
                  onClick={(e) => e.stopPropagation()}
                >
                  {part.text}
                </a>
              ) : (
                <Fragment key={i}>{part.text}</Fragment>
              )
            )}
          </span>
          <span className="float-right mt-1 ml-2 inline-flex translate-y-0.5 items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
            {formatTime(m.ts)}
            {m.queued && m.state === 'sent' && <span>Queued</span>}
            {m.mine && <Ticks state={m.state} />}
          </span>
        </button>
        <Reactions list={m.reactions} react={(emoji, on) => onReact(m, emoji, on)} />
      </div>
    </SwipeReply>
  )
}

function Ticks({ state }: { state: MessageView['state'] }) {
  switch (state) {
    case 'queued':
      return <span data-state="queued" className="text-xs">Queued</span>
    case 'pending':
      return <ClockIcon size={13} aria-label="Waiting to send" data-state="pending" />
    case 'sent':
      return <CheckIcon size={15} aria-label="Sent" data-state="sent" />
    case 'delivered':
      return <DoubleCheckIcon size={17} aria-label="Delivered" data-state="delivered" />
    case 'read':
      return <DoubleCheckIcon size={17} className="text-sky-500" aria-label="Read" data-state="read" />
    default:
      return null
  }
}

// ------------------------------------------------------------------ composer

function Composer({
  disabled,
  onCamera,
  roomId,
  replyTo,
  membersByPub,
  onCancelReply,
  onSend,
  onTyping,
}: {
  disabled: boolean
  roomId: string
  replyTo: Quote | null
  membersByPub: Map<string, MemberView>
  onCamera: () => void
  onCancelReply: () => void
  onSend: (text: string) => Promise<void>
  onTyping: (on: boolean) => void
}) {
  const draftKey = `sotto.draft.${roomId}`
  const [text, setText] = useState(() => sessionStorage.getItem(draftKey) ?? '')
  const [sending, setSending] = useState(false)
  const [emojis, setEmojis] = useState(false)
  const caret = useRef<number | undefined>(undefined)
  const insert = (emoji: string) => {
    const at = Math.min(caret.current ?? text.length, text.length)
    if (text.length + emoji.length > LIMITS.textChars) return
    setText(text.slice(0, at) + emoji + text.slice(at))
    caret.current = at + emoji.length
  }
  const ref = useRef<HTMLTextAreaElement>(null)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    sessionStorage.setItem(draftKey, text)
  }, [draftKey, text])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }, [text])

  const send = async () => {
    const value = text.trim()
    if (!value || disabled || sending) return
    onTyping(false)
    // Keep the text until it's saved: sending can wait a few seconds just after opening.
    setSending(true)
    try {
      await onSend(value)
      setText((now) => (now.startsWith(text) ? now.slice(text.length) : now))
      caret.current = undefined
    } catch {
      // still in the box
    } finally {
      setSending(false)
    }
    if (!emojis) ref.current?.focus()
  }

  const isTouch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  const replySender = replyTo ? membersByPub.get(replyTo.from) : undefined

  return (
    <div className="pb-safe pl-safe pr-safe border-t border-slate-900/5 bg-white/95 backdrop-blur dark:border-white/5 dark:bg-ink-800/95">
      {replyTo && (
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 pt-2">
          <ReplyIcon size={18} className="shrink-0 text-brand-700 dark:text-brand-500" />
          <div className="min-w-0 flex-1 rounded-lg border-l-4 border-brand-600 bg-slate-100 px-2 py-1 text-sm dark:bg-ink-900">
            <span className="block font-semibold text-brand-700 dark:text-brand-500">
              {replyTo.mine ? 'You' : (replySender?.name ?? 'Message')}
            </span>
            <span className="block truncate text-slate-600 dark:text-slate-300">{replyTo.text}</span>
          </div>
          <IconButton label="Cancel reply" onClick={onCancelReply}>
            <CloseIcon size={18} />
          </IconButton>
        </div>
      )}
      <form
        className="mx-auto flex max-w-3xl items-end gap-2 px-3 py-2"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <IconButton label="Create snap" onClick={onCamera}>
          <svg width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h3l2-3h6l2 3h3q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2Z"/><circle cx="12" cy="13" r="4"/>
          </svg>
        </IconButton>
        <IconButton label={emojis ? 'Close emojis' : 'Emojis'} onClick={() => setEmojis(!emojis)}>
          <svg width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5"/><path d="M8 14.5q4 4 8 0M9 9.5v.01M15 9.5v.01"/>
          </svg>
        </IconButton>
        <textarea
          onSelect={(e) => { caret.current = e.currentTarget.selectionStart }}
          onFocus={() => { if (isTouch) setEmojis(false) }}
          id="composer-input"
          ref={ref}
          rows={1}
          value={text}
          maxLength={LIMITS.textChars}
          placeholder="Message"
          aria-label="Message"
          enterKeyHint="send"
          onChange={(e) => {
            setText(e.target.value)
            if (e.target.value) {
              onTyping(true)
              if (idle.current) clearTimeout(idle.current)
              idle.current = setTimeout(() => onTyping(false), 4000)
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !isTouch && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
          className="max-h-40 min-h-11 flex-1 resize-none rounded-3xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-base leading-snug text-slate-900 outline-none placeholder:text-slate-400 focus:border-brand-600 focus:bg-white dark:border-white/10 dark:bg-ink-900 dark:text-white dark:focus:bg-ink-900"
        />
        <button
          type="submit"
          aria-label="Send"
          aria-busy={sending}
          disabled={disabled || sending || !text.trim()}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white transition enabled:active:scale-90 disabled:opacity-40 dark:bg-brand-600"
        >
          <SendIcon size={20} />
        </button>
      </form>
      {emojis && <div className="mx-auto max-w-3xl px-3 pb-2"><EmojiPicker pick={insert} /></div>}
    </div>
  )
}

// --------------------------------------------------------- message actions

function MessageActions({
  message,
  onClose,
  onReply,
  onReact,
  onInfo,
}: {
  message: MessageView | null
  onClose: () => void
  onReply: (m: MessageView) => void
  onReact: (m: MessageView, emoji: string) => void
  onInfo: (m: MessageView) => void
}) {
  const [all, setAll] = useState(false)
  useEffect(() => setAll(false), [message])
  if (!message) return null
  const copy = async () => {
    await navigator.clipboard?.writeText(message.text).catch(() => undefined)
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title="Message">
      <p className="mb-4 line-clamp-3 rounded-xl bg-slate-100 px-3 py-2 text-sm text-slate-700 dark:bg-ink-900 dark:text-slate-300">
        {message.text}
      </p>
      <div className="mb-4 flex justify-between" role="group" aria-label="React">
        {QUICK_REACTIONS.map((e) => {
          const mine = message.reactions.find((r) => r.emoji === e)?.mine
          return (
            <button
              key={e}
              type="button"
              aria-label={`React ${e}`}
              aria-pressed={mine ?? false}
              onClick={() => onReact(message, e)}
              className={`flex h-12 w-12 items-center justify-center rounded-full text-2xl transition active:scale-90 ${mine ? 'bg-brand-100 dark:bg-brand-800/50' : 'hover:bg-slate-100 dark:hover:bg-white/10'}`}
            >
              {e}
            </button>
          )
        })}
        <button type="button" aria-label="More emojis" aria-expanded={all} onClick={() => setAll(!all)}
          className="flex h-12 w-10 items-center justify-center rounded-full text-2xl text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10">＋</button>
      </div>
      {all && <EmojiPicker className="mb-4 h-60" pick={(e) => onReact(message, e)} />}
      <div className="divide-y divide-slate-900/5 dark:divide-white/5">
        <ActionRow icon={<ReplyIcon size={20} />} label="Reply" onClick={() => onReply(message)} />
        <ActionRow icon={<CopyIcon size={20} />} label="Copy text" onClick={copy} />
        {message.mine && <ActionRow icon={<InfoIcon size={20} />} label="Delivery info" onClick={() => onInfo(message)} />}
      </div>
    </Sheet>
  )
}

function ActionRow({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 py-2 text-left text-[15px] text-slate-900 dark:text-slate-100"
    >
      <span className="text-slate-500">{icon}</span>
      {label}
    </button>
  )
}

function MessageInfo({
  message,
  members,
  onClose,
}: {
  message: MessageView | null
  members: MemberView[]
  onClose: () => void
}) {
  if (!message) return null
  const others = members.filter((m) => !m.isSelf)
  const row = (m: MemberView) => {
    const read = message.readBy.includes(m.pub)
    const delivered = read || message.deliveredTo.includes(m.pub)
    return (
      <li key={m.pub} className="flex items-center gap-3 py-2">
        <Avatar emoji={m.emoji} color={m.color} size={32} />
        <span className="flex-1 text-[15px] text-slate-900 dark:text-slate-100">{m.name}</span>
        <span className={`text-sm ${read ? 'text-sky-600' : delivered ? 'text-slate-600 dark:text-slate-300' : 'text-slate-400'}`}>
          {read ? 'Read' : delivered ? 'Delivered' : m.inactive ? 'Inactive' : 'Not yet'}
        </span>
      </li>
    )
  }
  return (
    <Sheet open onClose={onClose} title="Delivery info">
      <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">
        {message.state === 'queued'
          ? 'The relay accepted the encrypted message. Waiting for a device to confirm delivery.'
          : message.state === 'pending'
          ? 'Waiting to send: nobody in this chat has received it yet. It will go out automatically when someone is online.'
          : message.state === 'sent'
            ? 'Stored on at least one other device. Each person below confirms delivery themselves.'
            : 'Confirmed by signed receipts from each device.'}
      </p>
      {others.length ? (
        <ul className="divide-y divide-slate-900/5 dark:divide-white/5">{others.map(row)}</ul>
      ) : (
        <p className="text-sm text-slate-500">Nobody else has joined yet.</p>
      )}
      {message.state === 'pending' && (
        <p className="mt-3 flex items-center gap-2 text-sm text-slate-500">
          <Spinner size={14} /> Will retry automatically
        </p>
      )}
    </Sheet>
  )
}
