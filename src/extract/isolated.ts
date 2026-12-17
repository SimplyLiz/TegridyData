import { type ChildProcess, fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ExtractError, type ExtractedText, type Extractor } from './extract.ts'

export interface ReadRequest {
  module: string
  exportName: string
  bytes: Uint8Array
  maxRssMb: number
  timeoutMs: number
}

export type ReadReply =
  | { ok: true; result: ExtractedText }
  /** `forUser`: Meldung eines ExtractError; Fehlerklassen überleben den Weg aus dem Prozess nicht. */
  | { ok: false; forUser: boolean; message: string }

export interface IsolationOptions {
  timeoutMs?: number
  /** Gesamter Speicher des Lese-Prozesses, auch ArrayBuffer außerhalb des Heaps. */
  maxRssMb?: number
  maxHeapMb?: number
}

const CHILD = fileURLToPath(new URL('./read-process.ts', import.meta.url))
const TOO_MUCH_MEMORY = 'Die Datei ist zu aufwendig: Das Lesen braucht zu viel Speicher.'
/** So endet V8, wenn der Heap voll ist: je nach System als Signal oder als Code. */
const ABORT_EXIT_CODE = 134
/** Damit beendet der Wächter im Lese-Prozess ihn bei zu viel Speicher. */
export const WATCHDOG_SIGNAL = 'SIGUSR2'

const children = new Set<ChildProcess>()
process.on('exit', () => {
  for (const child of children) child.kill('SIGKILL')
})

/** Serverweit liest höchstens ein Prozess, sonst addieren sich die Speichergrenzen. */
let turn: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const result = turn.then(run)
  turn = result.catch(() => {})
  return result
}

/**
 * Führt einen Extractor je Datei in einem eigenen Prozess aus. Fremde Dateien dürfen den Server
 * weder blockieren noch seinen Speicher aufbrauchen. Ein Thread genügt dafür nicht: Seine Grenze
 * zählt keine ArrayBuffer, und ein voller Heap kann den ganzen Server mitreißen.
 * `module` muss den Extractor unter dem Namen `exportName` bereitstellen.
 */
export function isolated(
  extractor: Extractor,
  module: URL,
  exportName: string,
  options: IsolationOptions = {},
): Extractor {
  const timeoutMs = options.timeoutMs ?? 60_000
  // Passt zu mem_limit in deploy/compose.yml: Wer das hier erhöht, erhöht auch dort.
  const maxRssMb = options.maxRssMb ?? 448
  const maxHeapMb = options.maxHeapMb ?? 320

  async function read(bytes: Uint8Array): Promise<ExtractedText> {
    const child = fork(CHILD, [], {
      // Keine Schlüssel aus der Umgebung des Servers.
      env: {},
      execArgv: [`--max-old-space-size=${maxHeapMb}`],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    children.add(child)
    let timer: NodeJS.Timeout | undefined
    try {
      const reply = await new Promise<ReadReply>((resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new ExtractError('Die Datei ist zu aufwendig: Das Lesen hat zu lange gedauert.'),
            ),
          timeoutMs,
        )
        child.once('message', (message) => resolve(message as ReadReply))
        child.once('error', reject)
        // Ein SIGKILL kommt nicht vom Wächter, sondern von außen, etwa vom Kernel bei vollem
        // Container. Dann liegt es nicht unbedingt an der Datei: Wiederholen ist sinnvoll.
        child.once('exit', (code, signal) =>
          reject(
            signal === WATCHDOG_SIGNAL || signal === 'SIGABRT' || code === ABORT_EXIT_CODE
              ? new ExtractError(TOO_MUCH_MEMORY)
              : new Error(`Lese-Prozess endete mit ${signal ?? `Code ${code}`}`),
          ),
        )
        const request: ReadRequest = {
          module: module.href,
          exportName,
          bytes,
          maxRssMb,
          timeoutMs,
        }
        child.send(request, (error) => {
          if (error) reject(error)
        })
      })
      if (reply.ok) return reply.result
      throw reply.forUser ? new ExtractError(reply.message) : new Error(reply.message)
    } finally {
      clearTimeout(timer)
      child.kill('SIGKILL')
      children.delete(child)
    }
  }

  return {
    kind: extractor.kind,
    parser: extractor.parser,
    extract: (bytes) => oneAtATime(() => read(bytes)),
  }
}
