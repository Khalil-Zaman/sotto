/**
 * Build-time network configuration. Everything here is public infrastructure
 * the project does not operate, and every value can be replaced with env vars
 * at build time (see .env.example). Users never configure networking.
 */
const list = (v: string | undefined): string[] | undefined => {
  if (v === undefined) return undefined
  return v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

const env = import.meta.env

export const APP_ID = 'sotto-p2p-messenger/v1'

/** Nostr relays used only for signalling. undefined = Trystero's maintained default list. */
export const RELAY_URLS: string[] | undefined = list(env.VITE_NOSTR_RELAYS)

/** How many relays to use at once. */
export const RELAY_REDUNDANCY = Number(env.VITE_NOSTR_REDUNDANCY ?? 5) || 5

/** STUN servers. Empty string disables STUN (useful for same-machine tests). */
export const STUN_URLS: string[] = list(env.VITE_STUN_URLS) ?? [
  'stun:stun.l.google.com:19302',
  'stun:stun.cloudflare.com:3478',
]

/** Optional TURN (not used in v0, but supported for self-hosters). */
export const TURN = env.VITE_TURN_URLS
  ? {
      urls: list(env.VITE_TURN_URLS) ?? [],
      username: env.VITE_TURN_USERNAME as string | undefined,
      credential: env.VITE_TURN_CREDENTIAL as string | undefined,
    }
  : undefined
