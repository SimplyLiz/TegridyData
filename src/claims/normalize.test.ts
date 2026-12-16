import { expect, test } from 'vitest'
import { normalizeClaim } from './normalize.ts'

const claim = (fields: object) => ({
  subject: 'Pumpe',
  attribute: 'Betrieb',
  value: 'im Freien',
  unit: null,
  negated: false,
  scope: null,
  period: null,
  ...fields,
})

test.each([
  ['Verneinung im Wert', { value: 'nicht im Freien' }, 'nicht im Freien', false],
  ['kein im Wert', { value: 'keine Haftung' }, 'keine Haftung', false],
  ['ohne am Anfang', { value: 'ohne Filter' }, 'Lieferung ohne Filter', false],
  ['nichts im Wert', { value: 'nichts anfassen' }, 'nichts anfassen', false],
  ['ohne mitten im Wert', { value: 'läuft ohne Filter' }, 'läuft ohne Filter', false],
  [
    'Verneinung im Merkmal',
    { attribute: 'nicht enthalten', value: 'Filter' },
    'keine Filter',
    false,
  ],
  ['nicht ohne', { value: 'ohne Filter' }, 'Betrieb nicht ohne Filter', true],
  ['Verbot im Merkmal', { attribute: 'Rauchverbot', value: 'Halle 3' }, 'kein Rauchen', false],
  ['Nein im Wert', { attribute: 'zulässig', value: 'Nein' }, 'nicht zulässig', false],
  ['unzulässig', { attribute: 'Unzulässige Nutzung' }, 'nicht im Freien', false],
  ['einfache Verneinung', {}, 'nicht im Freien', true],
  ['Wort enthält nur die Buchstaben', { value: 'Nichte' }, 'nicht die Nichte', true],
])('Verneinung: %s', (_, fields, quote, negated) => {
  expect(normalizeClaim(claim({ negated: true, ...fields }), quote).negated).toBe(negated)
})

test('setzt nie eine Verneinung', () => {
  expect(normalizeClaim(claim({ value: 'nicht im Freien' }), 'nicht im Freien').negated).toBe(false)
})

test.each([
  ['12 kg', 'kg', '12', 'kg'],
  ['höchstens 1.200 EUR', '€', 'höchstens 1.200', '€'],
  ['12', 'Euro', '12', '€'],
  ['12 € netto', '€', '12 € netto', null],
  ['12 bis 14', 'kg', '12 bis 14', 'kg'],
  ['kg', 'kg', 'kg', null],
  ['12 kg', null, '12 kg', null],
])('Einheit: %s und %s', (value, unit, expectedValue, expectedUnit) => {
  expect(normalizeClaim(claim({ value, unit }), '')).toMatchObject({
    value: expectedValue,
    unit: expectedUnit,
  })
})

test('streicht Wiederholungen und den Stand des Dokuments', () => {
  expect(normalizeClaim(claim({ scope: 'pumpe', period: 'im Freien' }), '')).toMatchObject({
    scope: null,
    period: null,
  })
  expect(normalizeClaim(claim({ period: 'Stand: 3. Mai' }), '').period).toBeNull()
  const kept = { scope: 'Halle 3', period: 'ab 3. Mai' }
  expect(normalizeClaim(claim(kept), '')).toMatchObject(kept)
})
