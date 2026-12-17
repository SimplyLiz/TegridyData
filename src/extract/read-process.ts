/** Eigener Prozess für genau eine Datei, gestartet von isolated.ts. */
import { Worker } from 'node:worker_threads'
import { ExtractError, type Extractor } from './extract.ts'
import { type ReadReply, type ReadRequest, WATCHDOG_SIGNAL } from './isolated.ts'

/**
 * Läuft in einem eigenen Thread, weil das Lesen den Hauptthread blockiert. Beendet den Prozess bei
 * zu viel Speicher, und nach Ablauf der Zeit auch dann, wenn der Server schon weg ist. Bei zu viel
 * Speicher mit `WATCHDOG_SIGNAL`: Node fängt es nicht ab, und der Server unterscheidet es von einem
 * SIGKILL von außen, etwa des Kernels bei vollem Container.
 */
const WATCHDOG = `
const { workerData } = require('node:worker_threads')
const end = Date.now() + workerData.timeoutMs + 5000
setInterval(() => {
  if (process.memoryUsage.rss() > workerData.maxRssMb * 1048576) {
    process.kill(process.pid, '${WATCHDOG_SIGNAL}')
  } else if (Date.now() > end) {
    process.kill(process.pid, 'SIGKILL')
  }
}, 20)
`

async function read({ module, exportName, bytes }: ReadRequest): Promise<ReadReply> {
  try {
    const extractor = (await import(module))[exportName] as Extractor
    return { ok: true, result: await extractor.extract(bytes) }
  } catch (error) {
    const forUser = error instanceof ExtractError
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
    return { ok: false, forUser, message: forUser ? error.message : detail }
  }
}

process.once('message', async (message) => {
  const request = message as ReadRequest
  const { maxRssMb, timeoutMs } = request
  const watchdog = new Worker(WATCHDOG, { eval: true, workerData: { maxRssMb, timeoutMs } })
  await new Promise((online) => watchdog.once('online', online))
  process.send?.(await read(request))
})
