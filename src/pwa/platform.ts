/** iPhone and iPad, where Home Screen apps get storage of their own. iPads say "Macintosh". */
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
export const isInstalled = () => (navigator as { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone)').matches
