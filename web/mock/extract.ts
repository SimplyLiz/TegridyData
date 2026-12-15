import { inflateRawSync } from 'node:zlib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PageSize, TextBox } from '../../src/shared/api.ts'

/** Liest `word/document.xml` und macht daraus Text mit `#`-Überschriften. Keine Tabellen, keine Listen. */
export function extractDocx(bytes: Uint8Array): string {
  const xml = zipEntry(Buffer.from(bytes), 'word/document.xml').toString('utf8')
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)]
    .map(([paragraph]) => {
      const level = /<w:pStyle w:val="(?:Heading|berschrift)(\d)"/.exec(paragraph)?.[1]
      const text = [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)]
        .map((match) => match[1] ?? '')
        .join('')
        .replace(/&(\w+);/g, (whole, name: string) => entities[name] ?? whole)
      return text && level ? `${'#'.repeat(Number(level))} ${text}` : text
    })
    .filter(Boolean)
    .join('\n\n')
}

function zipEntry(zip: Buffer, name: string): Buffer {
  let at = zip.readUInt32LE(zip.lastIndexOf('PK\x05\x06') + 16)
  while (zip.readUInt32LE(at) === 0x02014b50) {
    const nameLength = zip.readUInt16LE(at + 28)
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42)
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data = zip.subarray(start, start + zip.readUInt32LE(at + 20))
      return zip.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data)
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  throw new Error(`${name} fehlt`)
}

/** Grobe Extraktion für den Mock. Die echte liegt in src/extract. */
export async function extractPdf(
  bytes: Uint8Array,
): Promise<{ text: string; boxes: TextBox[]; pages: PageSize[] }> {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  const pdf = await task.promise
  const boxes: TextBox[] = []
  const pages: PageSize[] = []
  let text = ''
  for (let page = 1; page <= pdf.numPages; page++) {
    const proxy = await pdf.getPage(page)
    const { width, height } = proxy.getViewport({ scale: 1 })
    pages.push({ width, height })
    const content = await proxy.getTextContent()
    let lastY: number | null = null
    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue
      const y = height - item.transform[5]
      if (lastY !== null && text !== '') {
        const gap = Math.abs(y - lastY)
        if (gap > item.height * 1.8) text += '\n\n'
        else if (gap > 1) text += '\n'
        else if (!/\s$/.test(text)) text += ' '
      }
      lastY = y
      const start = text.length
      text += item.str
      boxes.push({
        page,
        start,
        end: text.length,
        x: item.transform[4],
        y: y - item.height * 0.85,
        width: item.width,
        height: item.height * 1.1,
      })
    }
    text += '\n\n'
  }
  await task.destroy()
  return { text: text.trimEnd(), boxes, pages }
}
