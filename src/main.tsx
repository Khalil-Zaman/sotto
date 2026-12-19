import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppController } from './app/controller'
import { trysteroTransport } from './network/trystero'
import { startPwa } from './pwa/register'
import { App } from './ui/App'
import { ControllerContext } from './ui/context'
import { applyTheme, watchSystemTheme } from './ui/theme'
import './ui/styles.css'

applyTheme()
watchSystemTheme()

const controller = new AppController(trysteroTransport())
void controller.init()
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
