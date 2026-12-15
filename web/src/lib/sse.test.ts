import { describe, expect, it } from 'vitest'
import { SseParser } from './sse.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('SseParser', () => {
  it('liefert bei jeder Chunkgröße dasselbe, auch mitten in UTF-8 und CRLF', () => {
    const stream = bytes(
      ': Hallo\r\nevent: text\r\ndata: {"text":"54 € für Küchen 🧊"}\r\n\r\nevent: final\ndata: a\ndata: b\n\n',
    )
    for (let size = 1; size <= stream.length; size++) {
      const parser = new SseParser()
      const messages = []
      for (let i = 0; i < stream.length; i += size) {
        messages.push(...parser.push(stream.slice(i, i + size)))
      }
      expect(messages).toEqual([
        { event: 'text', data: '{"text":"54 € für Küchen 🧊"}' },
        { event: 'final', data: 'a\nb' },
      ])
    }
  })

  it('verwirft ein Ereignis, das nicht abgeschlossen wurde', () => {
    expect(new SseParser().push(bytes('event: final\ndata: halb\n'))).toEqual([])
  })

  it('meldet Ereignisse ohne Daten nicht und kennt den Standardnamen', () => {
    expect(new SseParser().push(bytes('event: leer\n\ndata:ohne Leerzeichen\n\n'))).toEqual([
      { event: 'message', data: 'ohne Leerzeichen' },
    ])
  })
})
