import { providerOrigin, relayOrigins } from '../network/providers'

export const relays = relayOrigins(import.meta.env.VITE_MAILBOX_RELAY)
export const media = providerOrigin(import.meta.env.VITE_BLOSSOM_ORIGIN, 'https:')
/** Identifies this exact set. Chats move to a new set when the app is updated. */
export const provider = relays.length ? JSON.stringify([relays.join(','), media]) : undefined
export const destinations = [...relays, media].filter(Boolean).join(' · ')
