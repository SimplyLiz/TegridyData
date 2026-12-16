export interface Candidate {
  sourceId: string
  title: string
  text: string
}

export interface Similar {
  sourceId: string
  reason: 'name' | 'inhalt'
}

/**
 * Ab hier genügt der Inhalt allein, auch bei ganz anderem Namen. Auf den 28 Entwicklungsdokumenten
 * liegen fremde Paare unter 0,02 und Fassungen, in denen jede Zahl geändert ist, ab 0,49.
 */
export const SAME_CONTENT = 0.4
/** Gleicher Name bis auf Datum oder Nummer: Serien wie Protokolle heißen auch so, der Inhalt muss mitziehen. */
export const SERIES_CONTENT = 0.2

const SHINGLE = 4
/** Der Vergleich läuft im Serverprozess; der Anfang genügt für einen Vorschlag. */
const MAX_CHARS = 200_000

const MARKERS =
  /(?<![\p{L}\p{N}])(?:v|ver|vers|version|fassung|stand|rev|revision|entwurf|draft|final|neu|alt|aktuell|aktualisiert|kopie|copy)[ .]*\d*(?![\p{L}\p{N}])/gu

/** Kleinschreibung, Trennzeichen zu Leerzeichen, ohne Wörter wie „v2“ oder „final“. */
function baseName(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[_\-–—()[\],;+.]+/g, ' ')
    .replace(MARKERS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Zusätzlich ohne Zahlen: „Beschluss 2025-03-18“ und „Beschluss 2026-02-10“ bilden eine Serie. */
function seriesName(title: string): string {
  return baseName(title).replace(/\d+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Aktenzeichen wie „AB-123“. „SCAN0042“ und „IMG_0042“ vergibt ein Gerät, Jahreszahlen zählen auch nicht. */
const REFERENCE =
  /(?<![\p{L}\p{N}])(?!REV|VER)\p{Lu}{1,5}-(?!(?:19|20)\d{2}(?!\d))\d{2,}(?![\p{L}\p{N}])/gu

/** Verschiedene Aktenzeichen sind verschiedene Vorgänge, auch wenn der Text fast gleich ist. */
function isOtherReference(a: string, b: string): boolean {
  const left: string[] = a.normalize('NFKC').match(REFERENCE) ?? []
  const right: string[] = b.normalize('NFKC').match(REFERENCE) ?? []
  return left.length > 0 && right.length > 0 && !left.some((r) => right.includes(r))
}

function shingles(text: string): Set<string> {
  const words =
    text
      .slice(0, MAX_CHARS)
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  const result = new Set<string>()
  for (let i = 0; i < Math.max(1, words.length - SHINGLE + 1); i++) {
    if (words.length > 0) result.add(words.slice(i, i + SHINGLE).join(' '))
  }
  return result
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let common = 0
  for (const s of a) if (b.has(s)) common++
  return common / (a.size + b.size - common)
}

/** Anteil gemeinsamer Wortfolgen aus vier Wörtern, 0 bis 1. */
export function contentSimilarity(a: string, b: string): number {
  return jaccard(shingles(a), shingles(b))
}

/**
 * Ältere Quelle, deren neue Fassung `added` vermutlich ist. Nur ein Vorschlag, der Nutzer entscheidet.
 * Es gewinnt der ähnlichste Inhalt, bei Gleichstand die frühere Quelle in `candidates`.
 */
export function findPrevious(
  added: { title: string; text: string },
  candidates: Candidate[],
): Similar | null {
  const name = baseName(added.title)
  const series = seriesName(added.title)
  const own = shingles(added.text)
  let best: (Similar & { score: number }) | null = null
  for (const candidate of candidates) {
    if (isOtherReference(added.title, candidate.title)) continue
    const score = jaccard(own, shingles(candidate.text))
    const sameName = name !== '' && name === baseName(candidate.title)
    const sameSeries = series !== '' && series === seriesName(candidate.title)
    if (!sameName && score < (sameSeries ? SERIES_CONTENT : SAME_CONTENT)) continue
    if (best && best.score >= score) continue
    best = {
      sourceId: candidate.sourceId,
      reason: score >= SAME_CONTENT ? 'inhalt' : 'name',
      score,
    }
  }
  return best && { sourceId: best.sourceId, reason: best.reason }
}
