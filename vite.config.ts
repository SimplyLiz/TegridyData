import { createReadStream, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { type Connect, defineConfig, type Plugin } from 'vite'
import { appName } from './web/src/lib/app.ts'

const pdfjs = join(import.meta.dirname, 'node_modules/pdfjs-dist')
// Schriften, Zeichentabellen und Bilddecoder, die pdf.js zur Laufzeit nachlädt. quickjs wäre für Formularskripte.
const pdfAssets = ['cmaps', 'iccs', 'standard_fonts', 'wasm'].flatMap((folder) =>
  readdirSync(join(pdfjs, folder))
    .filter((name) => !name.startsWith('quickjs'))
    .map((name) => `${folder}/${name}`),
)

function pdfAssetsPlugin(): Plugin {
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      const known = new Set(pdfAssets)
      server.middlewares.use('/pdfjs', (request, response, next) => {
        const name = (request.url ?? '').slice(1)
        if (!known.has(name)) return next()
        if (name.endsWith('.wasm')) response.setHeader('Content-Type', 'application/wasm')
        if (name.endsWith('.js')) response.setHeader('Content-Type', 'text/javascript')
        createReadStream(join(pdfjs, name)).pipe(response)
      })
    },
    generateBundle() {
      for (const name of pdfAssets) {
        this.emitFile({
          type: 'asset',
          fileName: `pdfjs/${name}`,
          source: readFileSync(join(pdfjs, name)),
        })
      }
    },
  }
}

/** Der Seitentitel steht schon im HTML und nimmt denselben Namen wie die Oberfläche. */
function appNamePlugin(): Plugin {
  return {
    name: 'app-name',
    transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', appName),
  }
}

/** Nur mit ANCS_MOCK=1 und nur im Vite-Server, der Build lädt den Mock nie. */
function mockPlugin(): Plugin {
  const install = async (middlewares: Connect.Server) => {
    const { createMock } = await import('./web/mock/server.ts')
    const handle = createMock()
    middlewares.use((request, response, next) => {
      if (!request.url?.startsWith('/api/')) return next()
      handle(request, response).catch(next)
    })
  }
  return {
    name: 'api-mock',
    configureServer: (server) => install(server.middlewares),
    configurePreviewServer: (server) => install(server.middlewares),
  }
}

/** So streng, wie der echte Server ausliefern soll. pdf.js braucht wasm für manche Bildformate. */
const csp = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export default defineConfig(() => {
  const mock = process.env.ANCS_MOCK === '1'
  // Host bleibt der des Vite-Servers: Der Server lehnt Änderungen ab, wenn Origin nicht dazu passt.
  const proxy = mock ? {} : { '/api': { target: 'http://127.0.0.1:4173', changeOrigin: false } }
  return {
    root: 'web',
    plugins: [react(), appNamePlugin(), pdfAssetsPlugin(), ...(mock ? [mockPlugin()] : [])],
    build: { outDir: 'dist', emptyOutDir: true },
    server: { host: '127.0.0.1', port: 5183, strictPort: true, proxy },
    preview: {
      host: '127.0.0.1',
      port: 5183,
      strictPort: true,
      proxy,
      headers: { 'Content-Security-Policy': csp },
    },
  }
})
