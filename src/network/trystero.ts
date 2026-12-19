/**
 * RoomTransport over Trystero (Nostr strategy).
 *
 * Trystero handles relay discovery, encrypted signalling (our derived
 * password), WebRTC setup, chunking and its own reconnection to relays. We use
 * one message action for all frames and treat Trystero peer ids as the
 * transport ids that hello frames are bound to.
 */
import { joinRoom, type JsonValue } from 'trystero'
import { APP_ID, RELAY_REDUNDANCY, RELAY_URLS, STUN_URLS, TURN } from '../config'
import { LIMITS } from '../protocol/schema'
import type { JoinOptions, RoomTransport, TransportFactory, TransportIssue } from './transport'

type Handler<A extends unknown[]> = (...args: A) => void

export function trysteroTransport(): TransportFactory {
  return {
    async join({ roomId, password }: JoinOptions): Promise<RoomTransport> {
      const iceServers: RTCIceServer[] = STUN_URLS.length ? [{ urls: STUN_URLS }] : []
      const room = joinRoom(
        {
          appId: APP_ID,
          password,
          // our own Ed25519 identity is the one that matters; keep Trystero's per-session
          identity: 'none',
          maxReceiveBytes: LIMITS.frameBytes,
          rtcConfig: { iceServers },
          ...(TURN ? { turnConfig: [TURN] } : {}),
          relayConfig: {
            ...(RELAY_URLS ? { urls: RELAY_URLS } : {}),
            redundancy: RELAY_REDUNDANCY,
            warnOnRelayFailure: false,
          },
        },
        roomId
      )
      const self = await room.getSelf()
      const action = room.makeAction<JsonValue>('g')
      const frameHandlers: Handler<[unknown, string]>[] = []
      const joinHandlers: Handler<[string]>[] = []
      const leaveHandlers: Handler<[string]>[] = []
      const issueHandlers: Handler<[TransportIssue]>[] = []
      const connected = new Set<string>()

      action.onReceive(({ byteLength }) => byteLength <= LIMITS.frameBytes)
      action.onMessage((data, { peerId }) => frameHandlers.forEach((h) => h(data, peerId)))
      room.onPeerJoin(
        ({ peerId }) => {
          connected.add(peerId)
          joinHandlers.forEach((h) => h(peerId))
        },
        { replay: true }
      )
      room.onPeerLeave(({ peerId }) => {
        connected.delete(peerId)
        leaveHandlers.forEach((h) => h(peerId))
      })
      room.onError((err) => {
        const code: TransportIssue['code'] =
          err.code === 'relay-failed' || err.code === 'peer-connect-failed' ? err.code : 'other'
        issueHandlers.forEach((h) => h({ code, message: err.message }))
      })

      return {
        selfId: self.peerId,
        send(frame, to) {
          const target = to ?? null
          if (to && to.length === 0) return
          if (!to && connected.size === 0) return
          action.send(frame as JsonValue, { target: target ?? null }).catch(() => {
            // peer left mid-send; sync will retry
          })
        },
        onFrame: (h) => void frameHandlers.push(h),
        onPeerJoin: (h) => void joinHandlers.push(h),
        onPeerLeave: (h) => void leaveHandlers.push(h),
        onIssue: (h) => void issueHandlers.push(h),
        peers: () => [...connected],
        leave: () => room.leave(),
      }
    },
  }
}
