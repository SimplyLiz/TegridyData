import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

export type { PDFDocumentProxy }

GlobalWorkerOptions.workerSrc = workerUrl

// vite.config.ts liefert diese Dateien aus dem Paket mit aus.
const assets = `${import.meta.env.BASE_URL}pdfjs/`

export function openPdf(url: string): PDFDocumentLoadingTask {
  return getDocument({
    url,
    cMapUrl: `${assets}cmaps/`,
    iccUrl: `${assets}iccs/`,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
  })
}

/** Obergrenze je Seite, sonst verweigern mobile Browser die Zeichenfläche. */
const maxPixels = 16_000_000

/** Zeichnet in eine neue Fläche, damit die alte bis zum Schluss stehen bleibt. */
export function renderPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  width: number,
): { canvas: Promise<HTMLCanvasElement>; cancel: () => void } {
  let cancelled = false
  let stop = () => {}
  const draw = async () => {
    const page = await pdf.getPage(pageNumber)
    if (cancelled) throw new Error('abgebrochen')
    const base = page.getViewport({ scale: 1 })
    const wanted = (width / base.width) * devicePixelRatio
    const limit = Math.sqrt(maxPixels / (base.width * base.height))
    const viewport = page.getViewport({ scale: Math.min(wanted, limit) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const task = page.render({ canvas, viewport })
    stop = () => task.cancel()
    await task.promise
    return canvas
  }
  return {
    canvas: draw(),
    cancel: () => {
      cancelled = true
      stop()
    },
  }
}
