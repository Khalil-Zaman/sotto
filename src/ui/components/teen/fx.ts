// Sound and sparkle. Both are made here, so there is nothing to download.

let audio: AudioContext | undefined
let noise: AudioBuffer | undefined
const key = 'teen.mute'
let muted = (() => { try { return localStorage.getItem(key) === '1' } catch { return false } })()
export const isMuted = () => muted
export function setMuted(m: boolean) {
  muted = m
  try { m ? localStorage.setItem(key, '1') : localStorage.removeItem(key) } catch { /* private window */ }
}
/** Browsers only allow sound after a tap. */
export function wake() {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
  } catch { /* no sound here */ }
}
function brush(at: number, length: number, pitch: number, volume: number) {
  if (!audio) return
  if (!noise) {
    noise = audio.createBuffer(1, audio.sampleRate * 0.3, audio.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  }
  const source = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain()
  source.buffer = noise
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(pitch, at)
  filter.frequency.exponentialRampToValueAtTime(pitch * 0.45, at + length)
  filter.Q.value = 0.8
  gain.gain.setValueAtTime(volume, at)
  gain.gain.exponentialRampToValueAtTime(0.0008, at + length)
  source.connect(filter).connect(gain).connect(audio.destination)
  source.start(at, Math.random() * 0.1, length)
}
function bell(at: number, pitch: number, length: number, volume: number) {
  if (!audio) return
  for (const [ratio, level] of [[1, 1], [2.01, 0.35], [3.02, 0.12]] as const) {
    const osc = audio.createOscillator(), gain = audio.createGain()
    osc.frequency.value = pitch * ratio
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(volume * level, at + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0005, at + length / ratio)
    osc.connect(gain).connect(audio.destination)
    osc.start(at)
    osc.stop(at + length)
  }
}
export function sound(kind: 'deal' | 'play' | 'sweep' | 'trump' | 'mine' | 'win', count = 1) {
  if (muted || !audio || audio.state !== 'running' || document.visibilityState !== 'visible') return
  const t = audio.currentTime + 0.01
  if (kind === 'deal') for (let i = 0; i < count; i++) brush(t + i * 0.06, 0.05, 3200 + (i % 3) * 500, 0.1)
  if (kind === 'play') { brush(t, 0.05, 4200, 0.12); brush(t + 0.2, 0.09, 900, 0.32) }
  if (kind === 'sweep') brush(t, 0.26, 2400, 0.14)
  if (kind === 'trump') [392, 587].forEach((p, i) => bell(t + i * 0.1, p, 0.9, 0.07))
  if (kind === 'mine') [659, 988].forEach((p, i) => bell(t + i * 0.07, p, 0.6, 0.06))
  if (kind === 'win') [523, 659, 784, 1047, 1319].forEach((p, i) => bell(t + i * 0.11, p, 1.5, 0.07))
}

export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

interface Bit { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number; spin: number; color: string; leaf: boolean }
/** Gold dust on a canvas over the table. It only runs while something is moving. */
export function sparkler(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d')
  let bits: Bit[] = [], frame = 0, before = 0
  const colors = ['#fff3cf', '#f0d38a', '#cda85f', '#b98a3a']
  const tick = (now: number) => {
    const dt = Math.min(0.033, (now - before) / 1000)
    before = now
    const scale = Math.min(2, devicePixelRatio), w = canvas.clientWidth, h = canvas.clientHeight
    if (canvas.width !== Math.round(w * scale)) canvas.width = Math.round(w * scale)
    if (canvas.height !== Math.round(h * scale)) canvas.height = Math.round(h * scale)
    c!.setTransform(scale, 0, 0, scale, 0, 0)
    c!.clearRect(0, 0, w, h)
    bits = bits.filter(b => (b.age += dt) < b.life && b.y < h + 20)
    for (const b of bits) {
      b.vy += (b.leaf ? 120 : 260) * dt
      b.vx *= 1 - 1.3 * dt
      if (b.leaf) b.vy = Math.min(b.vy, 170)
      b.x += (b.vx + (b.leaf ? Math.sin(b.age * 4 + b.spin) * 40 : 0)) * dt
      b.y += b.vy * dt
      c!.globalAlpha = Math.max(0, Math.min(1, (b.life - b.age) * 2.2))
      c!.fillStyle = b.color
      if (b.leaf) {
        c!.save()
        c!.translate(b.x, b.y)
        c!.rotate(b.spin + b.age * 3)
        c!.scale(1, Math.cos(b.age * 7 + b.spin))
        c!.fillRect(-b.size, -b.size * 0.7, b.size * 2, b.size * 1.4)
        c!.restore()
      } else { c!.beginPath(); c!.arc(b.x, b.y, b.size * 0.4, 0, 7); c!.fill() }
    }
    if (bits.length) frame = requestAnimationFrame(tick)
    else { frame = 0; c!.clearRect(0, 0, w, h) }
  }
  const add = (n: number, make: () => Partial<Bit>) => {
    if (!c || still()) return
    for (let i = 0; i < n; i++) bits.push({ x: 0, y: 0, vx: 0, vy: 0, life: 1, age: 0, size: 2 + Math.random() * 3, spin: Math.random() * 6, color: colors[i % 4]!, leaf: false, ...make() })
    if (!frame) { before = performance.now(); frame = requestAnimationFrame(tick) }
  }
  return {
    burst(x: number, y: number, n = 26) {
      add(n, () => { const a = Math.random() * 6.3, v = 60 + Math.random() * 170; return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0.5 + Math.random() * 0.5 } })
    },
    shower() {
      add(130, () => ({ x: Math.random() * canvas.clientWidth, y: -20 - Math.random() * canvas.clientHeight * 0.8, vy: 60, life: 5 + Math.random() * 2, size: 3 + Math.random() * 4, leaf: true }))
    },
    stop() { cancelAnimationFrame(frame); frame = 0; bits = [] },
  }
}
