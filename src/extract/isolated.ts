import { Worker } from 'node:worker_threads'
import { ExtractError, type ExtractedText, type Extractor } from './extract.ts'

export type WorkerReply =
  | { ok: true; result: ExtractedText }
  /** `forUser`: Meldung eines ExtractError; Fehlerklassen überleben den Weg aus dem Thread nicht. */
  | { ok: false; forUser: boolean; message: string }

export interface IsolationOptions {
  timeoutMs?: number
  maxMemoryMb?: number
}

/**
 * Führt einen Extractor je Datei in einem eigenen Thread aus. Fremde Dateien dürfen den Server
 * weder blockieren noch seinen Speicher aufbrauchen; bei Überschreitung wird der Thread beendet.
 * `module` muss den Extractor unter dem Namen `exportName` bereitstellen.
 */
export function isolated(
  extractor: Extractor,
  module: URL,
  exportName: string,
  options: IsolationOptions = {},
): Extractor {
  const timeoutMs = options.timeoutMs ?? 60_000
  const maxMemoryMb = options.maxMemoryMb ?? 512

  async function extract(bytes: Uint8Array): Promise<ExtractedText> {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      workerData: { module: module.href, exportName, bytes },
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: maxMemoryMb },
    })
    let timer: NodeJS.Timeout | undefined
    try {
      const reply = await new Promise<WorkerReply>((resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new ExtractError('Die Datei ist zu aufwendig: Das Lesen hat zu lange gedauert.'),
            ),
          timeoutMs,
        )
        worker.once('message', resolve)
        worker.once('error', (error: NodeJS.ErrnoException) =>
          reject(
            error.code === 'ERR_WORKER_OUT_OF_MEMORY'
              ? new ExtractError('Die Datei ist zu aufwendig: Das Lesen braucht zu viel Speicher.')
              : error,
          ),
        )
        worker.once('exit', (code) => reject(new Error(`Lese-Thread endete mit Code ${code}`)))
      })
      if (reply.ok) return reply.result
      throw reply.forUser ? new ExtractError(reply.message) : new Error(reply.message)
    } finally {
      clearTimeout(timer)
      await worker.terminate()
    }
  }

  return { kind: extractor.kind, parser: extractor.parser, extract }
}
