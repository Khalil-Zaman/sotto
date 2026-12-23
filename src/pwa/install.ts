const file = import.meta.env.BASE_URL + 'manifest.webmanifest'

/**
 * iOS keeps the first manifest it finds in a page and ignores later changes, so
 * index.html ships without one and it is added here, once per page load.
 *
 * iOS also gives a Home Screen app empty storage. The only thing that reaches it
 * is the address its icon opens, so `hash` carries what the app needs. Browsers
 * never send the part after '#' to a server.
 */
export async function addManifest(hash?: string) {
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.href = file
  if (hash) {
    const base = location.origin + location.pathname
    const manifest = await (await fetch(file)).json() as { icons: { src: string }[] }
    const icons = manifest.icons.map(i => ({ ...i, src: new URL(i.src, base).href }))
    link.href = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify(
      { ...manifest, share_target: undefined, id: base, scope: base, start_url: base + hash, icons }))
  }
  document.head.append(link)
}
