/**
 * Vor dem Server geladen (`node --import`): leitet Claude-Aufrufe an das lokale Gateway von Keymaster.
 * Die App spricht fest mit api.anthropic.com, ein Lease gilt aber nur am Gateway. Nur für Tests.
 */
const direct = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname !== 'api.anthropic.com') return direct(input, init)
  // Erst hier prüfen: Die Worker zum Lesen der Dateien laden dieses Modul auch, ohne die Variable.
  const base = new URL(process.env.ANTHROPIC_BASE_URL ?? 'about:blank')
  if (input instanceof Request || !['127.0.0.1', 'localhost'].includes(base.hostname)) {
    throw new Error('Der App-Test läuft nur über einen Lease: keymaster exec --lease NAME')
  }
  return direct(`${base.href.replace(/\/$/, '')}${url.pathname}${url.search}`, init)
}
