import { defineConfig, loadEnv, type Plugin } from 'vite'
import { mediaOrigins, providerOrigin, relayOrigins } from './src/network/providers.ts'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * Content Security Policy, injected into the built index.html only (Vite's
 * dev server needs inline scripts for hot reload). Optional providers are restricted to configured origins.
 */
function csp(env: Record<string, string>): Plugin {
  const relays = (env.VITE_NOSTR_RELAYS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const connect = relays.length ? ["'self'", ...relays] : ["'self'", 'wss:']
  const mailbox = relayOrigins(env.VITE_MAILBOX_RELAY)
  const push = providerOrigin(env.VITE_PUSH_ORIGIN, 'https:')
  connect.push(...mailbox)
  if (mailbox.length) connect.push(...mediaOrigins(env.VITE_BLOSSOM_ORIGIN), ...(push ? [push] : []))
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `connect-src ${connect.join(' ')}`,
    "media-src blob:",
    "worker-src 'self'",
    // data: lets the app point an iPhone's Home Screen icon at the person's own chats.
    "manifest-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return {
    name: 'sotto-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`),
  }
}

/** src/pwa/install.ts adds the manifest at runtime, because iOS only reads the first one. */
const noStaticManifest: Plugin = {
  name: 'sotto-manifest',
  apply: 'build',
  enforce: 'post',
  transformIndexHtml: { order: 'post', handler: (html) => html.replace(/\s*<link rel="manifest"[^>]*>/, '') },
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    base: env.VITE_BASE ?? './',
    plugins: [
      react(),
      tailwindcss(),
      csp({ ...env, ...(process.env as Record<string, string>) }),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        strategies: 'injectManifest',
        srcDir: 'src/pwa',
        filename: 'sw.ts',
        includeAssets: ['icon.svg', 'apple-touch-icon.png'],
        manifest: {
          name: 'Sotto',
          short_name: 'Sotto',
          description: 'Chat, play games and share photos with family and friends. One link, no sign-up.',
          theme_color: '#0f766e',
          background_color: '#0b1416',
          display: 'standalone',
          start_url: '.',
          scope: '.',
          // Android: WhatsApp's "Export chat" can hand the file straight to Sotto. The service worker keeps it here.
          share_target: {
            action: 'share', method: 'POST', enctype: 'multipart/form-data',
            params: { files: [{ name: 'chat', accept: ['text/plain', 'text/*', '.txt', 'application/zip', '.zip'] }] },
          },
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        injectManifest: { rollupFormat: 'iife', globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
      }),
      noStaticManifest,
    ],
    build: {
      target: 'es2022', sourcemap: true,
      // Keep the rules library independently cacheable across app updates.
      rolldownOptions: { output: { codeSplitting: { groups: [
        { name: 'chess-rules', test: /node_modules[\\/]chess\.js[\\/]/ },
      ] } } },
    },
  }
})
