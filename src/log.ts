/** Interna gehören hierhin, nie in eine Meldung an den Nutzer. */
export type Log = (message: string, error?: unknown) => void

export const consoleLog: Log = (message, error) => {
  const time = new Date().toISOString()
  if (error === undefined) console.error(time, message)
  else console.error(time, message, error)
}
