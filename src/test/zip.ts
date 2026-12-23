import { deflateRawSync } from 'node:zlib'

/** A small zip writer, so tests can make exports of their own. */
export function zip(files: Record<string, string | Uint8Array>, { store = false, claim }: { store?: boolean; claim?: number } = {}): Buffer<ArrayBuffer> {
  const body: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content as string)
    const packed = store ? raw : deflateRawSync(raw)
    const title = Buffer.from(name)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    for (const [b, o] of [[head, 8], [entry, 10]] as const) {
      b.writeUInt16LE(store ? 0 : 8, o)
      b.writeUInt32LE(packed.length, o + 10)
      b.writeUInt32LE(claim ?? raw.length, o + 14)
      b.writeUInt16LE(title.length, o + 18)
    }
    entry.writeUInt32LE(at, 42)
    body.push(head, title, packed)
    list.push(entry, title)
    at += 30 + title.length + packed.length
  }
  const table = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(table.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...body, table, end]) as Buffer<ArrayBuffer>
}
