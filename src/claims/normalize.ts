import type { ExtractedClaim } from './extract.ts'

type Fields = Pick<
  ExtractedClaim,
  'subject' | 'attribute' | 'value' | 'unit' | 'negated' | 'scope' | 'period'
>

/** Bei jeder Änderung der Regeln erhöhen, sonst bleiben alte Aussagen stehen. */
export const NORMALIZE_VERSION = 2

const NOT = /(?<!\p{L})(nichts?|kein\p{L}*|nie|niemals|weder)(?!\p{L})/iu
const NO = /^nein(?!\p{L})/iu
const WITHOUT = /(?<!\p{L})ohne(?!\p{L})/iu
const NOT_WITHOUT = /(?<!\p{L})(nicht|nie|kein\p{L}*)\s+([^.;]*\s)?ohne(?!\p{L})/iu
const PROHIBITION = /(?<!\p{L})(\p{L}*verbot|verboten|untersagt|unzulässig\p{L}*)(?!\p{L})/iu
const ISSUE_DATE = /^stand(?!\p{L})/iu

const UNIT_NAMES = new Map([
  ['eur', '€'],
  ['euro', '€'],
  ['prozent', '%'],
])
const unitName = (unit: string) => UNIT_NAMES.get(unit.toLowerCase()) ?? unit

const isSame = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('de') === b.trim().toLocaleLowerCase('de')

/**
 * Das Modell schreibt die Verneinung oft in den Wert und setzt zusätzlich `negated`. Wörtlich gelesen
 * hieße das das Gegenteil. Die Verneinung im Wert genügt dann. Steht im Zitat „nicht ohne …“, ist
 * „ohne …“ dagegen genau das Verneinte.
 */
function isNegated({ attribute, value, negated }: Fields, quote: string): boolean {
  if (!negated) return false
  const isInValue =
    NO.test(value) ||
    NOT.test(value) ||
    PROHIBITION.test(value) ||
    (WITHOUT.test(value) && !NOT_WITHOUT.test(quote))
  return !isInValue && !PROHIBITION.test(attribute) && !NOT.test(attribute)
}

/** „12 kg“ mit Einheit „kg“ wird „12“. Steht um die Einheit noch mehr, bleibt der Wert ganz. */
function valueAndUnit({ value, unit }: Fields): Pick<Fields, 'value' | 'unit'> {
  if (unit === null) return { value, unit }
  const words = value.split(/\s+/)
  const last = words.at(-1) as string
  if (words.length > 1 && unitName(last) === unitName(unit)) {
    return { value: words.slice(0, -1).join(' '), unit: unitName(unit) }
  }
  const isRepeated = words.some((word) => unitName(word) === unitName(unit))
  return { value, unit: isRepeated ? null : unitName(unit) }
}

/** Räumt auf, was ohne Deutung des Textes feststeht. `quote` ist die Stelle im Dokument. */
export function normalizeClaim<T extends Fields>(claim: T, quote: string): T {
  const { subject, value, scope, period } = claim
  return {
    ...claim,
    ...valueAndUnit(claim),
    negated: isNegated(claim, quote),
    scope: scope !== null && isSame(scope, subject) ? null : scope,
    period: period !== null && (isSame(period, value) || ISSUE_DATE.test(period)) ? null : period,
  }
}
