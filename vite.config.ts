import { defineConfig, loadEnv, type Plugin } from 'vite'
import { providerOrigin, relayOrigins } from './src/network/providers.ts'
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
  const blossom = providerOrigin(env.VITE_BLOSSOM_ORIGIN, 'https:')
  connect.push(...mailbox)
  if (mailbox.length && blossom) connect.push(blossom)
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `connect-src ${connect.join(' ')}`,
    "media-src blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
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
        includeAssets: ['icon.svg', 'apple-touch-icon.png'],
        manifest: {
          name: 'Sotto',
          short_name: 'Sotto',
          description: 'Instant private rooms for small groups. Chat and play together by link.',
          theme_color: '#0f766e',
          background_color: '#0b1416',
          display: 'standalone',
          start_url: '.',
          scope: '.',
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          navigateFallback: 'index.html',
          cleanupOutdatedCaches: true,
        },
      }),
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
