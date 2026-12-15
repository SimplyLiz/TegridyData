import { parentPort, workerData } from 'node:worker_threads'
import { ExtractError, type Extractor } from './extract.ts'
import type { WorkerReply } from './isolated.ts'

const { module, exportName, bytes } = workerData as {
  module: string
  exportName: string
  bytes: Uint8Array
}

let reply: WorkerReply
try {
  const extractor = (await import(module))[exportName] as Extractor
  reply = { ok: true, result: await extractor.extract(bytes) }
} catch (error) {
  const forUser = error instanceof ExtractError
  reply = {
    ok: false,
    forUser,
    message: forUser
      ? error.message
      : error instanceof Error
        ? (error.stack ?? error.message)
        : String(error),
  }
}
parentPort?.postMessage(reply)
