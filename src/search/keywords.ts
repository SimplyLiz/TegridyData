/** Wert für `tokenize` der FTS5-Tabelle. Umlaute und Wortstämme erledigt schon `indexText`. */
export const TOKENIZE = 'unicode61 remove_diacritics 2'

const UMLAUTS: Record<string, string> = { ß: 'ss', ae: 'ä', oe: 'ö', ue: 'ü' }
const PLAIN: Record<string, string> = { ä: 'a', ö: 'o', ü: 'u' }

/** Stoppwortliste von Snowball, ohne „weg“, dazu Fragewörter und Modalverben. */
const STOP_WORDS = new Set(
  `aber alle allem allen aller alles als also am an ander andere anderem anderen anderer anderes
  anderm andern anderr anders auch auf aus bei bin bis bist da damit dann der den des dem die das
  daß derselbe derselben denselben desselben demselben dieselbe dieselben dasselbe dazu dein deine
  deinem deinen deiner deines denn derer dessen dich dir du dies diese diesem diesen dieser dieses
  doch dort durch ein eine einem einen einer eines einig einige einigem einigen einiger einiges
  einmal er ihn ihm es etwas euer eure eurem euren eurer eures für gegen gewesen hab habe haben hat
  hatte hatten hier hin hinter ich mich mir ihr ihre ihrem ihren ihrer ihres euch im in indem ins ist
  jede jedem jeden jeder jedes jene jenem jenen jener jenes jetzt kann kein keine keinem keinen
  keiner keines können könnte machen man manche manchem manchen mancher manches mein meine meinem
  meinen meiner meines mit muss musste nach nicht nichts noch nun nur ob oder ohne sehr sein seine
  seinem seinen seiner seines selbst sich sie ihnen sind so solche solchem solchen solcher solches
  soll sollte sondern sonst über um und uns unse unsem unsen unser unses unter viel vom von vor
  während war waren warst was weil weiter welche welchem welchen welcher welches wenn werde werden
  wie wieder will wir wird wirst wo wollen wollte würde würden zu zum zur zwar zwischen
  wann warum wer wem wen wessen weshalb wieso wozu woher wohin wofür womit viele vielen
  darf dürfen müssen sollen bitte gibt`
    .split(/\s+/)
    .map(umlauts),
)

function umlauts(word: string): string {
  return word.replace(/qu|ß|ae|oe|ue/g, (m) => UMLAUTS[m] ?? m)
}

export function isStopWord(word: string): boolean {
  return STOP_WORDS.has(umlauts(word.normalize('NFKC').toLowerCase()))
}

const PIECE = /[\p{L}\p{M}]+|\p{N}+/gu
const GROUP = /[\p{L}\p{M}\p{N}]+(?:[-‐‑–./,:_][\p{L}\p{M}\p{N}]+)*/gu

/**
 * Zusammenhängende Gruppen, zerlegt in Buchstaben- und Zifferfolgen: „KZ-12“ und „KZ12“ werden
 * beide zu [kz, 12], „§ 7“ und „§7“ zu [paragraf, 7]. Ligaturen werden aufgelöst, weiche
 * Trennzeichen und Akzente außer ä, ö, ü fallen weg, damit „Yildiz“ auch „Yıldız“ findet.
 */
function groups(text: string): string[][] {
  const clean = text
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/(?<![aou])\u0308|[\u0300-\u0307\u0309-\u036f]/g, '')
    .normalize('NFC')
    .replaceAll('ı', 'i')
    .replace(/§+\s*/g, ' paragraf-')
    .replace(/paragra(?:f|ph)(?:en)?\s+(?=\d)/g, 'paragraf-')
  return (clean.match(GROUP) ?? []).map((g) => g.match(PIECE) ?? [])
}

/** Inhalt der FTS-Spalte: Wortstämme, durch Leerzeichen getrennt. Nicht zum Anzeigen gedacht. */
export function indexText(text: string): string {
  return groups(text).flat().map(stem).join(' ')
}

/**
 * Sicherer MATCH-Ausdruck: Suchbegriffe in Anführungszeichen, mit OR verbunden. Kennungen wie
 * „KZ-12“ werden zur Wortfolge, damit nicht jede 12 trifft. `null`, wenn nur Stoppwörter und
 * Satzzeichen übrig bleiben.
 */
export function matchQuery(question: string): string | null {
  const terms = new Set<string>()
  for (const pieces of groups(question)) {
    const identifier = pieces.length > 1 && pieces.some((p) => /\p{N}/u.test(p))
    for (const [i, piece] of pieces.entries()) {
      const next = pieces[i + 1]
      if (identifier && next !== undefined && /\p{N}/u.test(piece + next))
        terms.add(`${stem(piece)} ${stem(next)}`)
      const alone = !identifier || /^[\p{L}\p{M}]{3,}$/u.test(piece)
      if (alone && !STOP_WORDS.has(umlauts(piece)) && piece !== 'paragraf') terms.add(stem(piece))
    }
  }
  return terms.size === 0 ? null : [...terms].map((t) => `"${t}"`).join(' OR ')
}

const VOWEL = /[aeiouyäöü]/

/** Position hinter dem ersten Nichtvokal nach einem Vokal ab `from`, sonst das Wortende. */
function region(word: string, from: number): number {
  let i = from
  while (i < word.length && !VOWEL.test(word[i] as string)) i++
  while (i < word.length && VOWEL.test(word[i] as string)) i++
  return Math.min(i + 1, word.length)
}

/**
 * Deutscher Snowball-Stemmer 3.0.1 (snowballstem.org, BSD), erwartet Kleinbuchstaben in NFC.
 * `U` und `Y` stehen zwischendurch für u und y, die als Konsonant zählen.
 */
export function stem(input: string): string {
  let w = input
  for (let i = 1; i < w.length - 1; i++) {
    const c = w[i] as string
    if (
      (c === 'u' || c === 'y') &&
      VOWEL.test(w[i - 1] as string) &&
      VOWEL.test(w[i + 1] as string)
    )
      w = w.slice(0, i) + c.toUpperCase() + w.slice(i + 1)
  }
  w = umlauts(w)

  const first = region(w, 0)
  const r1 = w.length < 3 ? w.length : Math.max(first, 3)
  const r2 = w.length < 3 ? w.length : region(w, first)
  /** Längste passende Endung abtrennen, wenn sie in der Region liegt. */
  const cut = (endings: RegExp, start: number): [string, string] | null => {
    const at = w.search(endings)
    return at === -1 || at < start ? null : [w.slice(0, at), w.slice(at)]
  }

  let hit = cut(/(?:erinnen|erin|ern|er|em|en|es|e|lns|ln|s)$/, r1)
  if (hit) {
    const [rest, end] = hit
    if (end === 'em') w = rest.endsWith('syst') ? w : rest
    else if (end === 's') w = /[bdfghklmnrt]$/.test(rest) ? rest : w
    else if (end === 'ln' || end === 'lns') w = `${rest}l`
    else if (end === 'e' || end === 'en' || end === 'es') w = rest.replace(/niss$/, 'nis')
    else w = rest
  }

  hit = cut(/(?:est|en|er|st|et)$/, r1)
  if (hit) {
    const [rest, end] = hit
    if (end === 'st') w = /...[bdfghklmnt]$/.test(rest) ? rest : w
    else if (end === 'et')
      w = /[dfgklmnrstUzä]$/.test(rest) && !/(?:geordn|intern|plan|tick|tr)$/.test(rest) ? rest : w
    else w = rest
  }

  hit = cut(/(?:isch|lich|heit|keit|end|ung|ig|ik)$/, r2)
  if (hit) {
    const [rest, end] = hit
    const also = (endings: RegExp, start: number) => {
      const at = rest.search(endings)
      return at === -1 || at < start ? rest : rest.slice(0, at)
    }
    if (end === 'end' || end === 'ung') w = also(/(?<!e)ig$/, r2)
    else if (end === 'lich' || end === 'heit') w = also(/(?:er|en)$/, r1)
    else if (end === 'keit') w = also(/(?:lich|ig)$/, r2)
    else w = rest.endsWith('e') ? w : rest
  }

  return w.toLowerCase().replace(/[äöü]/g, (c) => PLAIN[c] as string)
}
