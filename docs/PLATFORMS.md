# Platform notes

What browsers do that matters to a peer-to-peer messaging app, and how Sotto handles it. Behaviour
marked *expected* comes from browser documentation and hasn't been verified on devices for this project
yet (see TESTING.md).

## Background connections

No mobile browser keeps WebRTC connections alive for long in the background, and a PWA gets no
background execution without push. Sotto assumes it's only connected while visible:

- on `visibilitychange` → visible, `pageshow` and `online`, every room resumes immediately: it rejoins
  if it has no peers, otherwise it re-syncs
- while visible, a room with no peers retries with exponential backoff and jitter (2 s up to 2 min)
- messages written while disconnected stay in the outbox and go out on the next connection

## iPhone and iPad (Safari, WebKit)

- *Expected:* Safari may delete all script-writable storage for a site after 7 days without a visit,
  unless the site is added to the Home Screen. Settings explains this, and adding to the Home Screen is
  the recommended way to use Sotto on iOS.
- *Expected:* backgrounding suspends the page within seconds.
- *Checked on the iOS 27.1 simulator:* a Home Screen app starts with empty storage, so its icon carries the
  person and chats over. Older iOS versions and Chrome on iPhone are untested.
- `navigator.storage.persist()` is requested when you create or join a chat. Safari's answer varies.
- Web Locks are used for single-tab mode. Where they're unavailable, the app runs without the guard.

## Android (Chrome)

- *Expected:* "Install app" turns it into a standalone PWA. Chrome usually grants persistent storage to
  installed apps.
- Background tabs are frozen after a few minutes. Same handling as above.

## Desktop

- Chrome, Edge, Firefox and Safari all support everything used. Only Chromium has been tested
  (automated).
- Wide screens show the chat list beside the open chat.

## Networks

- Without TURN, two devices behind symmetric NAT (common on mobile carriers and some corporate
  networks) may never connect directly. They can still exchange messages through a third member both
  can reach.
- Some networks block WebSockets to unknown hosts, which stops relay discovery. Trystero tries several
  relays.

## Private browsing

Storage is wiped when the private window closes, and with it the identity and every chat. Settings
says so.
