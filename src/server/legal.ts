import type { Operator } from '../shared/api.ts'

const FIELDS = [
  ['name', 'ANCS_OPERATOR_NAME'],
  ['address', 'ANCS_OPERATOR_ADDRESS'],
  ['email', 'ANCS_OPERATOR_EMAIL'],
  ['hoster', 'ANCS_HOSTER'],
] as const

/**
 * Angaben für Impressum und Datenschutz aus der Umgebung. Nur vollständig oder gar nicht:
 * `missing` nennt, was fehlt, damit der Start es melden kann. In einer env-Datei steht die
 * Anschrift in einer Zeile, `\n` darin trennt die Zeilen.
 */
export function operatorFrom(env: Record<string, string | undefined>): {
  operator: Operator | null
  missing: string[]
} {
  const value = (key: string) =>
    (env[key] ?? '')
      .replaceAll('\\n', '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n')
  const missing = FIELDS.filter(([, key]) => !value(key)).map(([, key]) => key)
  if (missing.length > 0) return { operator: null, missing }
  const [name, address, email, hoster] = FIELDS.map(([, key]) => value(key)) as [
    string,
    string,
    string,
    string,
  ]
  return { operator: { name, address, email, hoster }, missing }
}
