import { useEffect, useState } from 'react'
import { localDevice } from '../../crypto/devices'
import { safetyCode } from '../../crypto/identity'
import { provider } from '../../app/mailConfig'
import { useController, useSnapshot } from '../context'
import { formatBytes } from '../format'
import { goBack, navigate } from '../router'
import { getTheme, setTheme, type Theme } from '../theme'
import { Advanced, Avatar, Button, IconButton, Section, Sheet, Toggle, TopBar } from '../components/common'
import { BackIcon, ChevronRight } from '../components/icons'
import { NotificationSettings } from '../components/Notifications'
import { MoveChats } from '../components/MoveChats'
import { ProfileSheet } from '../components/sheets'

export function SettingsScreen() {
  const snap = useSnapshot()
  const controller = useController()
  const self = snap.self
  const [profileOpen, setProfileOpen] = useState(false)
  const [backupOpen, setBackupOpen] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [code, setCode] = useState('')
  const [theme, setThemeState] = useState<Theme>(getTheme())

  useEffect(() => {
    if (self) void safetyCode(localDevice(self).person).then(setCode)
  }, [self])
  if (!self) return null
  const storage = snap.storage

  return (
    <div className="h-app flex flex-col bg-slate-50 dark:bg-ink-900">
      <TopBar>
        <IconButton label="Back" onClick={() => goBack()}>
          <BackIcon />
        </IconButton>
        <h1 className="flex-1 px-1 text-lg font-semibold text-slate-900 dark:text-white">Settings</h1>
      </TopBar>
      <main className="pl-safe pr-safe pb-safe flex-1 overflow-y-auto">
        <div className="mx-auto max-w-xl px-4 py-5">
          <Section>
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="flex w-full items-center gap-4 py-3 text-left"
            >
              <Avatar emoji={self.profile.emoji} color={self.profile.color} size={56} />
              <span className="flex-1">
                <span className="block text-lg font-semibold text-slate-900 dark:text-white">{self.profile.name}</span>
                <span className="block font-mono text-xs tracking-wider text-slate-500">Safety code {code}</span>
              </span>
              <ChevronRight size={20} className="text-slate-400" />
            </button>
          </Section>

          <NotificationSettings />

          <Section title="Privacy">
            <Toggle
              label="Read receipts"
              description="Let others see when you've read their messages. Delivery receipts are always sent."
              checked={self.settings.readReceipts}
              onChange={(v) => void controller.updateSettings({ ...self.settings, readReceipts: v })}
            />
          </Section>

          <Section title="Appearance">
            <div className="flex gap-2 py-3" role="radiogroup" aria-label="Theme">
              {(['system', 'light', 'dark'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={theme === t}
                  onClick={() => {
                    setTheme(t)
                    setThemeState(t)
                  }}
                  className={`min-h-11 flex-1 rounded-xl text-sm font-semibold capitalize transition ${theme === t ? 'bg-brand-700 text-white dark:bg-brand-600' : 'bg-slate-100 text-slate-700 dark:bg-ink-700 dark:text-slate-200'}`}
                >
                  {t}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Other apps">
            <div className="py-3">
              <Button variant="secondary" className="w-full" onClick={() => navigate({ name: 'import' })}>Import a WhatsApp chat</Button>
            </div>
          </Section>

          <Advanced>
            {provider && <Section title="Messages">
            <Toggle
              label="Offline delivery"
              description="Deliver messages when you're not online together. Encrypted copies wait on outside relays, which see your IP address, sizes and timing. You can change this per chat."
              checked={self.settings.offlineDelivery ?? true}
              onChange={(v) => void controller.updateSettings({ ...self.settings, offlineDelivery: v })}
            />
            </Section>}
          <Section title="This device">
            <div className="space-y-1 py-3 text-sm text-slate-600 dark:text-slate-300">
              {localDevice(self).role === 'primary' ? <>
                <p className="font-semibold text-slate-900 dark:text-white">Primary device</p>
                <p>This device holds your identity key. You can back up your identity or move your chats from here.</p>
              </> : <p>Linked device · Manage your identity on your primary device.</p>}
            </div>
          </Section>

          <Section title="Installed app">
            <div className="space-y-3 py-3 text-sm text-slate-600 dark:text-slate-300">
              <p>If the installed app shows your chats, you’re all set. If it opens empty, move your chats before using another invite.</p>
              <MoveChats />
            </div>
          </Section>

          <Section title="Your data">
            <div className="space-y-3 py-3 text-sm text-slate-600 dark:text-slate-300">
              <p>
                Your identity and every chat live only in this browser. There is no account and no cloud backup.
                <strong className="text-slate-900 dark:text-white">
                  {' '}
                  Clearing site data, using private browsing, or uninstalling deletes them for good.
                </strong>{' '}
                Others in a chat can sync history back to you if you rejoin with the invite link.
              </p>
              <ul className="space-y-1">
                <li>
                  Storage:{' '}
                  {storage.durable ? (
                    storage.persisted ? (
                      <span className="text-emerald-700 dark:text-emerald-400">protected from automatic cleanup</span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-300">the browser may clear it if space runs low</span>
                    )
                  ) : (
                    <span className="text-red-600">not available: history is lost when you close the tab</span>
                  )}
                  {storage.usageBytes !== undefined && <> · {formatBytes(storage.usageBytes)} used</>}
                </li>
              </ul>
              {storage.durable && !storage.persisted && (
                <Button variant="secondary" onClick={() => void controller.requestPersistence()}>
                  Ask browser to keep my data
                </Button>
              )}
              <p className="text-xs text-slate-500">
                On iPhone, add Sotto to your Home Screen: Safari may otherwise delete site data after 7 days
                without a visit.
              </p>
            </div>
            <div className="flex gap-2 border-t border-slate-900/5 py-3 dark:border-white/5">
              <Button variant="secondary" className="flex-1" onClick={() => setBackupOpen(true)}>
                Back up identity
              </Button>
              <Button variant="secondary" className="flex-1" onClick={() => setRestoreOpen(true)}>
                Restore
              </Button>
            </div>
          </Section>

          <Section title="About">
            <div className="space-y-2 py-3 text-sm text-slate-600 dark:text-slate-300">
              <p>
                Sotto v0 is an open-source proof of concept. It has not been independently security reviewed:
                don't rely on it where your safety depends on secrecy.
              </p>
              <p>
                Connections are set up through public Nostr relays, which see that someone is looking for peers but
                not what you say. People in a chat can see each other's IP addresses, as with any peer-to-peer app.
              </p>
            </div>
          </Section>
          </Advanced>
        </div>
      </main>

      <ProfileSheet open={profileOpen} onClose={() => setProfileOpen(false)} />
      <BackupSheet open={backupOpen} onClose={() => setBackupOpen(false)} />
      <RestoreSheet open={restoreOpen} onClose={() => setRestoreOpen(false)} />
    </div>
  )
}

function BackupSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const controller = useController()
  const [revealed, setRevealed] = useState(false)
  useEffect(() => {
    if (!open) setRevealed(false)
  }, [open])
  const data = open ? controller.exportIdentity() : ''
  const download = () => {
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'sotto-identity-backup.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <Sheet open={open} onClose={onClose} title="Back up identity">
      <p className="mb-3 text-[15px] text-slate-600 dark:text-slate-300">
        This file contains your secret key. Anyone who has it can sign messages as you. Keep it somewhere private.
        It doesn't contain your chats: rejoin them with their invite links.
      </p>
      {revealed ? (
        <pre className="mb-3 max-h-40 overflow-auto rounded-xl bg-slate-100 p-3 text-xs break-all whitespace-pre-wrap dark:bg-ink-900 dark:text-slate-300">
          {data}
        </pre>
      ) : (
        <Button variant="secondary" className="mb-3 w-full" onClick={() => setRevealed(true)}>
          Show backup text
        </Button>
      )}
      <Button className="w-full" onClick={download}>
        Download backup file
      </Button>
    </Sheet>
  )
}

function RestoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const controller = useController()
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const restore = async () => {
    try {
      await controller.importIdentity(text)
      setText('')
      setError('')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore')
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Restore identity">
      <p className="mb-3 text-[15px] text-slate-600 dark:text-slate-300">
        Paste a backup to use your old identity on this device. Only do this on a device with no chats yet, and
        stop using the old device: one identity active on two devices at once causes conflicts.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        aria-label="Backup text"
        className="mb-2 w-full rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs outline-none focus:border-brand-600 dark:border-white/10 dark:bg-ink-900 dark:text-white"
      />
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      <Button className="w-full" disabled={!text.trim()} onClick={() => void restore()}>
        Restore
      </Button>
    </Sheet>
  )
}
