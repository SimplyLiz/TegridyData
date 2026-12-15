import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PageSize, TextBox } from '../../src/shared/api.ts'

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
