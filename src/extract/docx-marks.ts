/**
 * Verborgener Text und gelöschte Absatzmarken im XML eines Word-Teils. Beides behandelt mammoth
 * anders als Word. Im XML steht `<` nur vor Tags, Suchen nach Tags ist hier sicher.
 */

/** Vorlage, die verborgene Läufe bekommen: mammoth reicht sie durch, der Text wird dann übergangen. */
export const HIDDEN_STYLE = 'everlast-verborgen'

const OFF = /w:val\s*=\s*["'](?:0|false|off)["']/

/** Eigenschaften eines Laufs bis zum früheren Stand (`rPrChange`), der nicht mehr gilt. */
const RUN_PROPERTIES = /(<w:r(?:\s[^>]*)?>\s*<w:rPr\s*>)((?:(?!<w:rPrChange|<\/w:rPr>)[\s\S])*)/g

export function markHiddenRuns(xml: string): string {
  return xml.replace(RUN_PROPERTIES, (all, open: string, properties: string) => {
    const hidden = /<w:vanish(?=[\s/>])([^>]*)>/.exec(properties)
    if (!hidden || OFF.test(hidden[1] ?? '')) return all
    return `${open}<w:rStyle w:val="${HIDDEN_STYLE}"/>${properties}`
  })
}

const TAG = /<(\/?)w:(p|pPr|rPrChange|r|rStyle|t|sym|del|vanish)(?=[\s/>])([^>]*)>/g

/** Folgt ein Absatz? Textmarken und Ähnliches dazwischen zählen nicht. */
const PARAGRAPH_NEXT =
  /(?:\s|<\/?w:(?:bookmark|comment|perm|move|proofErr)\w*(?:\s[^>]*)?>)*<w:p[\s/>]/y

interface Paragraph {
  /** Sichtbarer Text, eigener oder aus einem davor angehängten Absatz. */
  text: boolean
  /** Stelle der Angabe, dass die Absatzmarke gelöscht oder verborgen ist. */
  deleted: [number, number] | null
  hidden: [number, number] | null
}

/**
 * Ist eine Absatzmarke gelöscht, hängt mammoth den Text an den nächsten Absatz, auch wenn der in
 * einer Tabelle steht oder fehlt. Word lässt den Absatz dann stehen. Nach `markHiddenRuns()`.
 *
 * Ein ganz verborgener Absatz gilt als gelöscht, sonst zählte er in einer Liste mit.
 */
export function settleParagraphMarks(xml: string): string {
  const edits: { at: [number, number]; by: string }[] = []
  const open: Paragraph[] = []
  let carried = false
  let properties = 0
  let former = 0
  let deletions = 0
  let hiddenRun = false
  for (const match of xml.matchAll(TAG)) {
    const [tag, slash, name, attributes = ''] = match
    const closes = slash === '/'
    const empty = attributes.endsWith('/')
    const step = empty ? 0 : closes ? -1 : 1
    const at: [number, number] = [match.index, match.index + tag.length]
    const paragraph = open.at(-1)
    if (name === 'pPr') properties += step
    else if (name === 'rPrChange') former += step
    else if (name === 'r') hiddenRun = false
    else if (name === 'rStyle') hiddenRun = attributes.includes(HIDDEN_STYLE)
    else if (name === 'del' && properties === 0) deletions += step
    else if (name === 'p' && !closes) {
      if (!empty) open.push({ text: carried, deleted: null, hidden: null })
      carried = false
    } else if (name === 'p' && paragraph) {
      open.pop()
      const { text, deleted, hidden } = paragraph
      PARAGRAPH_NEXT.lastIndex = at[1]
      if (deleted && text) {
        if (PARAGRAPH_NEXT.test(xml)) carried = true
        else edits.push({ at: deleted, by: '' })
      } else if (hidden && !deleted && !text) {
        edits.push({ at: hidden, by: '<w:del/>' })
      }
    } else if (paragraph && !closes && former === 0) {
      if (properties > 0) {
        if (name === 'del') paragraph.deleted = at
        if (name === 'vanish' && !OFF.test(attributes)) paragraph.hidden = at
      } else if ((name === 't' || name === 'sym') && deletions === 0 && !hiddenRun) {
        paragraph.text = true
      }
    }
  }
  let result = ''
  let end = 0
  for (const { at, by } of edits.sort((a, b) => a.at[0] - b.at[0])) {
    result += xml.slice(end, at[0]) + by
    end = at[1]
  }
  return result + xml.slice(end)
}
