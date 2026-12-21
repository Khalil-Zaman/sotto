import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppController } from './app/controller'
import { trysteroTransport } from './network/trystero'
import { readHandover } from './crypto/handover'
import { addManifest } from './pwa/install'
import { isInstalled, isIOS } from './pwa/platform'
import { startPwa } from './pwa/register'
import { App } from './ui/App'
import { ControllerContext } from './ui/context'
import { applyTheme, watchSystemTheme } from './ui/theme'
import './ui/styles.css'

applyTheme()
watchSystemTheme()

// A Home Screen icon may carry the person over from the browser. Remove it from
// the address at once. Only iPhone apps need it, and links never open inside those.
// Android opens links in the installed app, where one could plant an identity.
const handover = readHandover(location.hash)
if (location.hash.startsWith('#move=')) history.replaceState(null, '', location.pathname + location.search + '#/')

const controller = new AppController(trysteroTransport(), isIOS() && isInstalled() ? handover : undefined)
void controller.init()
// On iPhone the controller adds a manifest that carries the person's chats.
if (!isIOS()) void addManifest()
startPwa()

// test/debug hook: lets end-to-end tests inspect engine state (no secrets exposed)
;(window as unknown as { __sotto: unknown }).__sotto = {
  status: () => controller.getSnapshot().status,
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ControllerContext.Provider value={controller}>
      <App />
    </ControllerContext.Provider>
  </StrictMode>
)
