import type { Code, InlineCode, Nodes, Parent, Root, Table, Text } from 'mdast'
import { Fragment, type ReactNode, useMemo } from 'react'
import {
  closeBold,
  isGenderStar,
  listNumbers,
  parseDocx,
  parseMarkdown,
  safeUrl,
  sourcePositions,
} from '../lib/markdown.ts'

/** Ein Stück des Texts, etwa ein Satz mit Beleg. Die Grenzen dürfen mitten in `**…**` liegen. */
export interface Part {
  text: string
  className?: string | undefined
  /** Markierte Stelle. Der Schlüssel ist je Beleg ein anderer, damit der Strich neu läuft. */
  mark?: string
  /** Steht direkt hinter dem letzten sichtbaren Zeichen des Stücks. */
  after?: ReactNode
}

interface Props {
  parts: Part[]
  className: string
  /** Der Text wächst noch. */
  live?: boolean
  /** `docx` ist der Text aus dem DOCX-Import, dort sind `*` und `_` wörtlich gemeint. */
  kind?: 'md' | 'docx'
  /** Ebene der Überschrift, unter der der Text steht. */
  below?: 2 | 3
}

export function Markdown({ parts, className, live = false, kind = 'md', below = 3 }: Props) {
  const joined = parts.map((part) => part.text).join('')
  const source = live ? closeBold(joined) : joined
  const root = useMemo(
    () => (kind === 'docx' ? parseDocx(source) : parseMarkdown(source)),
    [source, kind],
  )
  return (
    <div className={`markdown ${className}`} data-kind={kind === 'docx' ? kind : undefined}>
      {new Renderer(source, parts, root, below).render(root)}
    </div>
  )
}

interface Range {
  start: number
  end: number
  className: string | undefined
  mark: string | undefined
}

class Renderer {
  private readonly source: string
  private readonly below: number
  private readonly ranges: Range[] = []
  /** Was hinter welches Zeichen eines Knotens gehört. */
  private readonly anchored = new Map<Nodes, Map<number, ReactNode[]>>()
  /** Stücke ohne sichtbares Zeichen davor. */
  private readonly loose: ReactNode[] = []

  constructor(source: string, parts: Part[], root: Root, below: number) {
    this.source = source
    this.below = below
    const visible = parts.some((part) => part.after) ? visibleCharacters(root, source) : []
    let start = 0
    let index = 0
    for (const { text, className, mark, after } of parts) {
      const end = start + text.trimEnd().length
      if (className || mark) this.ranges.push({ start, end, className, mark })
      while (index < visible.length && (visible[index]?.position ?? end) < end) index++
      if (after) {
        const content = <Fragment key={`after-${start}`}>{after}</Fragment>
        const last = visible[index - 1]
        if (last) {
          const anchors = this.anchored.get(last.node) ?? new Map<number, ReactNode[]>()
          anchors.set(last.index, [...(anchors.get(last.index) ?? []), content])
          this.anchored.set(last.node, anchors)
        } else {
          this.loose.push(content)
        }
      }
      start += text.length
    }
  }

  render(root: Root): ReactNode {
    return (
      <>
        {this.loose.length > 0 && <p>{this.loose}</p>}
        {this.children(root)}
      </>
    )
  }

  private children(parent: Parent): ReactNode[] {
    return parent.children.map((node) => <Fragment key={startOf(node)}>{this.node(node)}</Fragment>)
  }

  private node(node: Nodes): ReactNode {
    switch (node.type) {
      case 'text':
        return this.text(node)
      case 'inlineCode':
        return <code>{this.text(node)}</code>
      case 'strong':
        return <strong>{this.children(node)}</strong>
      case 'emphasis':
        return isGenderStar(this.source, startOf(node)) ? (
          <>
            {this.styled('*', startOf(node))}
            {this.children(node)}
            {this.styled('*', endOf(node) - 1, undefined, undefined, 1)}
          </>
        ) : (
          <em>{this.children(node)}</em>
        )
      case 'link': {
        const href = safeUrl(node.url)
        return (
          <>
            {href ? (
              <a href={href} title={href} target="_blank" rel="noreferrer">
                {this.children(node)}
              </a>
            ) : (
              this.children(node)
            )}
            {this.anchored.get(node)?.get(0)}
          </>
        )
      }
      case 'break':
        return <br />
      case 'paragraph':
        return <p>{this.children(node)}</p>
      case 'heading': {
        const Tag = `h${Math.min(6, node.depth + this.below)}` as 'h3' | 'h4' | 'h5' | 'h6'
        return <Tag data-level={node.depth}>{this.children(node)}</Tag>
      }
      case 'blockquote':
        return <blockquote>{this.children(node)}</blockquote>
      case 'list': {
        if (!node.ordered) return <ul>{node.children.map((item) => this.item(item))}</ul>
        const numbers = listNumbers(this.source, node.children.map(startOf))
        return (
          <ol start={node.start ?? 1}>
            {node.children.map((item, index) => this.item(item, numbers?.[index]))}
          </ol>
        )
      }
      case 'code': {
        const after = this.anchored.get(node)?.get(0)
        return (
          <>
            <pre>
              <code>{this.text(node)}</code>
            </pre>
            {after && <p>{after}</p>}
          </>
        )
      }
      case 'table':
        return this.table(node)
      case 'thematicBreak':
        return <hr />
      default:
        return this.source.slice(startOf(node), endOf(node))
    }
  }

  private item(item: Parent & Nodes, value?: number): ReactNode {
    return (
      <li key={startOf(item)} value={value}>
        {this.children(item)}
      </li>
    )
  }

  private table(table: Table): ReactNode {
    // Ohne `align` stammt die Tabelle aus DOCX, dort ist keine Kopfzeile bekannt.
    const head = table.align ? table.children[0] : undefined
    const body = head ? table.children.slice(1) : table.children
    const cells = (row: Table['children'][number], Tag: 'th' | 'td') => (
      <tr key={startOf(row)}>
        {row.children.map((cell, column) => (
          <Tag key={startOf(cell)} data-align={table.align?.[column] ?? undefined}>
            {this.children(cell)}
          </Tag>
        ))}
      </tr>
    )
    return (
      <div className="table-scroll">
        <table>
          {head && <thead>{cells(head, 'th')}</thead>}
          {body.length > 0 && <tbody>{body.map((row) => cells(row, 'td'))}</tbody>}
        </table>
      </div>
    )
  }

  private text(node: Text | InlineCode | Code): ReactNode[] {
    const positions = positionsOf(node, this.source)
    // Hinter einem Codeblock steht der Beleg in einer eigenen Zeile.
    const anchors = node.type === 'code' ? undefined : this.anchored.get(node)
    const output: ReactNode[] = []
    let from = 0
    let current = this.rangeAt(positions[0] ?? 0)
    const push = (to: number) => {
      const piece = node.value.slice(from, to)
      if (piece === '') return
      output.push(
        this.styled(piece, positions[from] ?? 0, (positions[to - 1] ?? 0) + 1, current, from),
      )
      from = to
    }
    for (const [index, position] of positions.entries()) {
      const next = this.rangeAt(position)
      if (next !== current) push(index)
      current = next
      const after = anchors?.get(index)
      if (after) {
        const word = /\S+$/.exec(node.value.slice(from, index + 1))
        // Ein sehr langes Wort, etwa eine Adresse, muss umbrechen können.
        if (word && word[0].length <= longestHeld) {
          push(from + word.index)
          const held = output.length
          push(index + 1)
          output.push(
            <span key={`held-${index}`} className="held">
              {output.splice(held)}
              {after}
            </span>,
          )
        } else {
          push(index + 1)
          output.push(...after)
        }
      }
    }
    push(node.value.length)
    return output
  }

  private styled(
    text: string,
    start: number,
    end = start + 1,
    range = this.rangeAt(start),
    key = 0,
  ): ReactNode {
    if (!range) return text
    if (range.mark === undefined) {
      return (
        <span key={key} className={range.className}>
          {text}
        </span>
      )
    }
    // Auszeichnung wie `**` am Rand der Stelle zählt nicht als Fortsetzung.
    const goesOn = (from: number, to: number) => /[\p{L}\p{N}]/u.test(this.source.slice(from, to))
    return (
      <Marked
        key={range.mark}
        continues={goesOn(range.start, start)}
        continued={goesOn(end, range.end)}
      >
        {text}
      </Marked>
    )
  }

  private rangeAt(position: number): Range | undefined {
    return this.ranges.find(({ start, end }) => position >= start && position < end)
  }
}

/** Bis zu dieser Länge bleibt ein Wort mit seinen Belegnummern in einer Zeile. */
const longestHeld = 24

interface MarkedProps {
  children: string
  continues?: boolean
  continued?: boolean
}

/** Eine Stelle über mehrere Blöcke besteht aus mehreren `mark`, die nahtlos anschließen. */
export function Marked({ children, continues, continued }: MarkedProps) {
  return (
    <mark
      data-testid="mark"
      data-thread-end
      data-continues={continues || undefined}
      data-continued={continued || undefined}
    >
      {children}
    </mark>
  )
}

interface Character {
  node: Nodes
  index: number
  position: number
}

/** Alle sichtbaren Zeichen außer Leerraum, in der Reihenfolge des Texts. */
function visibleCharacters(root: Root, source: string): Character[] {
  const found: Character[] = []
  const visit = (node: Nodes, link: Nodes | null) => {
    if (node.type === 'text' || node.type === 'inlineCode') {
      for (const [index, position] of positionsOf(node, source).entries()) {
        if (!node.value[index]?.trim()) continue
        // Eine Schaltfläche darf nicht im Link stehen, sie kommt dahinter.
        found.push(link ? { node: link, index: 0, position } : { node, index, position })
      }
    } else if (node.type === 'code') {
      found.push({ node, index: 0, position: startOf(node) })
    } else if ('children' in node) {
      for (const child of node.children) visit(child, node.type === 'link' ? node : link)
    }
  }
  visit(root, null)
  return found
}

function positionsOf(node: Text | InlineCode | Code, source: string): number[] {
  if (node.type === 'code') {
    const firstLine = source.indexOf('\n', startOf(node)) + 1
    return sourcePositions(node.value, source, firstLine, endOf(node))
  }
  const ticks =
    node.type === 'inlineCode' ? (/^`*/.exec(source.slice(startOf(node)))?.[0].length ?? 0) : 0
  return sourcePositions(node.value, source, startOf(node) + ticks, endOf(node) - ticks)
}

const startOf = (node: Nodes) => node.position?.start.offset ?? 0
const endOf = (node: Nodes) => node.position?.end.offset ?? 0
