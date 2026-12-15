export interface SseMessage {
  event: string
  data: string
}

/**
 * Zerlegt einen SSE-Strom. Chunks dürfen überall enden: mitten in einem UTF-8-Zeichen,
 * in einer Zeile oder zwischen CR und LF. Ein Ereignis ohne abschließende Leerzeile verfällt.
 */
export class SseParser {
  #decoder = new TextDecoder()
  #rest = ''
  #event = ''
  #data: string[] = []

  push(chunk: Uint8Array): SseMessage[] {
    this.#rest += this.#decoder.decode(chunk, { stream: true })
    const messages: SseMessage[] = []
    let from = 0
    while (true) {
      const end = this.#lineEnd(from)
      if (end === null) break
      const message = this.#line(this.#rest.slice(from, end.at))
      if (message) messages.push(message)
      from = end.next
    }
    this.#rest = this.#rest.slice(from)
    return messages
  }

  #lineEnd(from: number): { at: number; next: number } | null {
    for (let i = from; i < this.#rest.length; i++) {
      const char = this.#rest[i]
      if (char === '\n') return { at: i, next: i + 1 }
      if (char !== '\r') continue
      // Ob ein LF folgt, steht erst im nächsten Chunk.
      if (i + 1 === this.#rest.length) return null
      return { at: i, next: this.#rest[i + 1] === '\n' ? i + 2 : i + 1 }
    }
    return null
  }

  #line(line: string): SseMessage | null {
    if (line === '') {
      const message = { event: this.#event || 'message', data: this.#data.join('\n') }
      const hasData = this.#data.length > 0
      this.#event = ''
      this.#data = []
      return hasData ? message : null
    }
    const colon = line.indexOf(':')
    if (colon === 0) return null
    const field = colon < 0 ? line : line.slice(0, colon)
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') this.#event = value
    if (field === 'data') this.#data.push(value)
    return null
  }
}
