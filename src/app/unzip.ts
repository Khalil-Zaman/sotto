/** Reads a zip without loading it all: chat exports with photos can be very large. */
export interface ZipEntry { name: string; size: number; packed: number; method: number; at: number }

const damaged = () => Error('That zip file is damaged. Please export the chat again.')
const view = async (file: Blob, from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer())

export async function zipEntries(file: Blob): Promise<ZipEntry[]> {
  const start = Math.max(0, file.size - 65_557)
  const tail = await view(file, start, file.size)
  let end = tail.byteLength - 22
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw damaged()
  const [count, size, at] = [tail.getUint16(end + 10, true), tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)]
  if (at === 0xffffffff || count === 0xffff) throw Error('That export is too big. Export it again without media.')
  if (at + size > file.size) throw damaged()
  const list = await view(file, at, at + size)
  const entries: ZipEntry[] = []
  for (let p = 0; entries.length < count;) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== 0x02014b50) throw damaged()
    const [name, extra, note] = [28, 30, 32].map(o => list.getUint16(p + o, true)) as [number, number, number]
    if (p + 46 + name > list.byteLength) throw damaged()
    entries.push({
      name: new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, name)),
      method: list.getUint16(p + 10, true), packed: list.getUint32(p + 20, true), size: list.getUint32(p + 24, true), at: list.getUint32(p + 42, true),
    })
    p += 46 + name + extra + note
  }
  return entries
}

/** Never unpacks more than `limit`, whatever the file claims. */
export async function unzip(file: Blob, entry: ZipEntry, limit: number, type = ''): Promise<Blob> {
  if (Math.max(entry.size, entry.method ? 0 : entry.packed) > limit) throw Error('A file in that export is too big.')
  const head = await view(file, entry.at, entry.at + 30)
  if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50 || (entry.method !== 0 && entry.method !== 8)) throw damaged()
  const from = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true)
  const packed = file.slice(from, from + entry.packed)
  if (!entry.method) return new Blob([await packed.arrayBuffer()], { type })
  const reader = packed.stream().pipeThrough(new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>).getReader()
  const parts: Uint8Array<ArrayBuffer>[] = []
  for (let size = 0; ;) {
    const { done, value } = await reader.read()
    if (done) return new Blob(parts, { type })
    if ((size += value.length) > limit) {
      await reader.cancel()
      throw Error('A file in that export is too big.')
    }
    parts.push(value)
  }
}
