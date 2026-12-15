import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Originale als Dateien. Der Name ist immer der Hash des Inhalts, nie eine Nutzereingabe. */
export interface OriginalFiles {
  /** Synchron, damit Schreiben und Eintragen in die Datenbank nicht mit dem Löschen kollidieren. */
  write(hash: string, bytes: Uint8Array): void
  read(hash: string): Promise<Uint8Array>
  remove(hash: string): void
  /** Entfernt, was ein Absturz zwischen Datei und Datenbank übrig gelassen hat. */
  removeExcept(hashes: Set<string>): void
}

export function originalFiles(dir: string): OriginalFiles {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = (hash: string) => {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Ungültiger Datei-Hash')
    return join(dir, hash)
  }
  return {
    write(hash, bytes) {
      const target = path(hash)
      if (existsSync(target)) return
      const temp = `${target}.${randomUUID()}.tmp`
      try {
        writeFileSync(temp, bytes, { mode: 0o600, flush: true })
        renameSync(temp, target)
      } finally {
        rmSync(temp, { force: true })
      }
    },
    read: (hash) => readFile(path(hash)),
    remove: (hash) => rmSync(path(hash), { force: true }),
    removeExcept(hashes) {
      for (const name of readdirSync(dir)) {
        const ours = /^[0-9a-f]{64}(\.[0-9a-f-]+\.tmp)?$/.test(name)
        if (ours && !hashes.has(name)) rmSync(join(dir, name), { force: true })
      }
    },
  }
}
