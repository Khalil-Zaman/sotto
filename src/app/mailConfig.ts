import { mediaOrigins, providerOrigin, relayOrigins } from '../network/providers'

export const relays = relayOrigins(import.meta.env.VITE_MAILBOX_RELAY)
export const media = mediaOrigins(import.meta.env.VITE_BLOSSOM_ORIGIN)
/** Identifies this exact set. Chats move to a new set when the app is updated. */
export const provider = relays.length ? JSON.stringify([relays.join(','), media.join(',')]) : undefined
export const destinations = [...relays, ...media].join(' · ')
/** Notifications rely on relays: a buzz is only useful if the message can be fetched. */
export const pushOrigin = provider && providerOrigin(import.meta.env.VITE_PUSH_ORIGIN, 'https:')
