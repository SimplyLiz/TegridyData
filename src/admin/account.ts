/** Für wessen Konto gerade gearbeitet wird. So kommt es bis zur Kostenbremse, ohne durch jeden Aufruf zu wandern. */
import { AsyncLocalStorage } from 'node:async_hooks'

const storage = new AsyncLocalStorage<string | null>()

/** Gilt für alles, was `work` beginnt, auch nach einem await. null: kein Konto bekannt. */
export const forAccount = <T>(userId: string | null, work: () => T): T => storage.run(userId, work)

export const currentAccount = (): string | null => storage.getStore() ?? null
