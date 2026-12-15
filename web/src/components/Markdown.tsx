import type { InlineCode, Nodes, Parent, Root, Table, Text } from 'mdast'
import { Fragment, type ReactNode, useMemo } from 'react'
import {
  closeBold,
  isGenderStar,
  listNumbers,
  parseMarkdown,
  safeUrl,
  sourcePositions,
} from '../lib/markdown.ts'

/** Ein Stück des Texts, etwa ein Satz mit Beleg. Die Grenzen dürfen mitten in `**…**` liegen. */
export interface Part {
  text: string
  className?: string | undefined
  /** Steht direkt hinter dem letzten sichtbaren Zeichen des Stücks. */
  after?: ReactNode
}

interface Props {
  parts: Part[]
  className: string
  /** Der Text wächst noch. */
  live?: boolean
}

export function Markdown({ parts, className, live = false }: Props) {
  const joined = parts.map((part) => part.text).join('')
  const source = live ? closeBold(joined) : joined
  const root = useMemo(() => parseMarkdown(source), [source])
  return (
    <div className={`markdown ${className}`}>{new Renderer(source, parts, root).render(root)}</div>
  )
}

interface Range {
  start: number
  end: number
  className: string | undefined
}

class Renderer {
  private readonly source: string
  private readonly ranges: Range[] = []
  /** Was hinter welches Zeichen eines Knotens gehört. */
  private readonly anchored = new Map<Nodes, Map<number, ReactNode[]>>()
  /** Stücke ohne sichtbares Zeichen davor. */
  private readonly loose: ReactNode[] = []

  constructor(source: string, parts: Part[], root: Root) {
    this.source = source
    const visible = visibleCharacters(root, source)
    let start = 0
    let index = 0
    for (const { text, className, after } of parts) {
      const end = start + text.trimEnd().length
      this.ranges.push({ start, end, className })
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
            {this.styled('*', endOf(node) - 1)}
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
        // Über der Antwort steht die Frage als h3.
        const Tag = `h${Math.min(6, node.depth + 3)}` as 'h4' | 'h5' | 'h6'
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
              <code>{node.value}</code>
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
    const [head, ...body] = table.children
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

  private text(node: Text | InlineCode): ReactNode[] {
    const positions = positionsOf(node, this.source)
    const anchors = this.anchored.get(node)
    const output: ReactNode[] = []
    let from = 0
    let current = this.classAt(positions[0] ?? 0)
    const push = (to: number) => {
      const piece = node.value.slice(from, to)
      if (piece === '') return
      output.push(
        current ? (
          <span key={from} className={current}>
            {piece}
          </span>
        ) : (
          piece
        ),
      )
      from = to
    }
    for (const [index, position] of positions.entries()) {
      const next = this.classAt(position)
      if (next !== current) push(index)
      current = next
      const after = anchors?.get(index)
      if (after) {
        push(index + 1)
        output.push(...after)
      }
    }
    push(node.value.length)
    return output
  }

  private styled(text: string, position: number): ReactNode {
    const className = this.classAt(position)
    return className ? <span className={className}>{text}</span> : text
  }

  private classAt(position: number): string | undefined {
    return this.ranges.find(({ start, end }) => position >= start && position < end)?.className
  }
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

function positionsOf(node: Text | InlineCode, source: string): number[] {
  const ticks =
    node.type === 'inlineCode' ? (/^`*/.exec(source.slice(startOf(node)))?.[0].length ?? 0) : 0
  return sourcePositions(node.value, source, startOf(node) + ticks, endOf(node) - ticks)
}

const startOf = (node: Nodes) => node.position?.start.offset ?? 0
const endOf = (node: Nodes) => node.position?.end.offset ?? 0
