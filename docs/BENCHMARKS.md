# Group-size benchmark

`npm run bench -- 2 5 10 20`

N isolated Chromium contexts on **one machine** join one room through an invite link, using the local
relay with STUN off.

- **Full mesh:** time from opening the invite until every peer sees all the others online (verified
  hello received).
- **Message to all:** time from pressing Send on one peer until every other peer has rendered the
  message.

## Results (2026-12-19, headless Chromium, Linux container, single run)

| Peers | Full mesh | Message to all |
| ---: | ---: | ---: |
| 2 | 212 ms | 95 ms |
| 5 | 378 ms | 147 ms |
| 10 | 998 ms | 392 ms |
| 20 | 2,684 ms | 1,580 ms |

## How to read this

- Every browser shares one machine's CPU, and every connection is loopback with no NAT and no relay
  latency. Real devices on real networks will be slower, especially the first connection (public relays
  add roughly 1 to 10 s), and some pairs won't connect without TURN.
- 20 peers works but costs 190 WebRTC connections in a full mesh, and per-message fan-out grows with
  group size. v0 is tuned for **2 to 10**. For bigger rooms, Trystero's `scale()` plugin (multi-hop
  gossip) is the next step: see ROADMAP.md.
- Single run, no statistics. Re-run on your hardware before drawing conclusions.
