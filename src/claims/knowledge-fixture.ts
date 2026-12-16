/** Für Tests: antwortet auf die Prompts der Warteschlange nach einfachen Regeln, ohne Modell. */
import { classified, labelsIn } from './relate-fixture.ts'

export type Kind = 'bedingungen' | 'erschliessen' | 'einordnen' | 'gegenpruefen' | 'nachpruefen'

export function kindOf(user: string): Kind {
  if (user.includes('### Passage ')) return 'erschliessen'
  if (user.includes('### Kandidaten ')) return 'einordnen'
  if (!user.includes('### Aussagen ')) return 'bedingungen'
  return user.includes('### Dokument ') ? 'nachpruefen' : 'gegenpruefen'
}

const claimLines = (user: string, pattern: RegExp) =>
  [...user.matchAll(pattern)].map((m) => JSON.parse(m[1] as string) as Record<string, string>)

/**
 * Liest jede Zeile „Merkmal: Wert“ als Aussage und „Gilt …“ als Bedingung. Gleiches Merkmal mit
 * anderem Wert widerspricht sich, bis eine Stelle sagt, dass ein Wert ersetzt ist. „Wert (2027)“
 * nennt einen Zeitraum, verschiedene Zeiträume vertragen sich.
 */
export function read(user: string): unknown {
  switch (kindOf(user)) {
    case 'bedingungen':
      return {
        conditions: [...user.matchAll(/^Gilt .+$/gm)].map(([quote]) => ({
          quote,
          kind: 'geltungsbereich',
        })),
      }
    case 'erschliessen': {
      const passage = user.slice(user.indexOf('### Passage '))
      return {
        claims: [...passage.matchAll(/^(\w+): (.+?)(?: \((\d{4})\))?$/gm)].map(
          ([quote, attribute, value, period]) => ({
            quote,
            subject: 'Vertrag',
            attribute,
            value,
            unit: null,
            basis: null,
            negated: false,
            modality: 'gilt',
            scope: null,
            period: period ?? null,
          }),
        ),
      }
    }
    case 'einordnen': {
      const [claim] = claimLines(user, /^(\{.+\})$/gm)
      const results = claimLines(user, /^Kandidat \d+: (.+)$/gm).map((other, i) => ({
        candidate: i + 1,
        evidence: [],
        kind:
          other.Merkmal !== claim?.Merkmal
            ? 'ohne Bezug'
            : other.Wert === claim?.Wert
              ? 'gleich'
              : 'widerspricht',
        question: null,
      }))
      return classified(results)
    }
    case 'gegenpruefen': {
      const sides = claimLines(user, /^Aussage \d: (.+)$/gm)
      const years = sides.map((side) => side.Zeitraum)
      const places = user.split(/^(?=### Stelle \d)/m).slice(1)
      const at = places.findIndex((place) => place.includes('ist ersetzt'))
      if (years[0] && years[1] && years[0] !== years[1]) {
        const dated = places.findIndex((place) => place.includes(`(${years[0]})`))
        const line = /^.+ \(\d{4}\)$/m.exec(places[dated] ?? '')?.[0] ?? ''
        return {
          supported1: true,
          supported2: true,
          sameAttribute: true,
          evidence: [{ place: dated + 1, quote: line }],
          verdict: 'vereinbar',
          current: null,
          extent: 'ganz',
          question: null,
        }
      }
      const quote = /^.+ ist ersetzt.*$/m.exec(places[at] ?? '')?.[0] ?? ''
      const loser = quote ? sides.findIndex((side) => quote.startsWith(`${side.Wert} `)) : -1
      return {
        supported1: true,
        supported2: true,
        sameAttribute: true,
        evidence: loser < 0 ? [] : [{ place: at + 1, quote }],
        verdict: loser < 0 ? 'widerspricht' : 'löst ab',
        current: loser < 0 ? null : (labelsIn(user)[1 - loser] ?? null),
        extent: 'ganz',
        question: null,
      }
    }
    case 'nachpruefen':
      return {
        results: [...user.matchAll(/^(\d+)\. Gegenstand/gm)].map(([, nr]) => ({
          nr: Number(nr),
          quote: null,
          result: 'nein',
        })),
      }
  }
}
