import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Extractor } from '../extract/extract.ts'
import { txtExtractor } from '../extract/txt.ts'
import type {
  AnswerStreamEvent,
  AnswerView,
  LegalView,
  NotebookView,
  Operator,
} from '../shared/api.ts'
import { createApp, MAX_FILE_BYTES } from './app.ts'
import { operatorFrom } from './legal.ts'
import { ACCOUNT_MAX_FAILURES, MAX_FAILURES, WINDOW_MS } from './login-limit.ts'
import { hashPassword, passwordCheck } from './password.ts'
import { fakeEmbedder, scriptedModel, setup } from './test-setup.ts'

const PASSWORD = 'richtig langes Passwort'
const ORIGIN = 'http://localhost'
let passwordHash = ''
beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD)
})

const pdfExtractor: Extractor = {
  kind: 'pdf',
  parser: 'test',
  extract: async () => ({ text: 'PDF-Text', boxes: [], pages: [], pagesWithoutText: [] }),
}

async function start(
  options: Parameters<typeof setup>[0] & {
    trustProxy?: boolean
    secureCookie?: boolean
    web?: boolean
    loggedOut?: boolean
    operator?: Operator | null
  } = {},
) {
  const t = setup({ extractors: [txtExtractor, pdfExtractor], passwordHash, ...options })
  const webRoot = join(t.dir, 'dist')
  if (options.web) {
    mkdirSync(join(webRoot, 'assets'), { recursive: true })
    writeFileSync(join(webRoot, 'index.html'), '<title>TegridyData</title>')
    writeFileSync(join(webRoot, 'assets', 'pdf.worker-abc.mjs'), 'export {}')
  }
  const app = createApp({
    ...t,
    kinds: t.extractors.map((e) => e.kind),
    secureCookie: options.secureCookie ?? true,
    trustProxy: options.trustProxy ?? false,
    ...(options.operator !== undefined && { operator: options.operator }),
    webRoot,
  })
  let cookie = ''
  function request(
    method: string,
    path: string,
    init: {
      json?: unknown
      body?: string | FormData
      headers?: Record<string, string>
      ip?: string
    } = {},
  ) {
    const headers: Record<string, string> = { cookie, ...init.headers }
    if (method !== 'GET') headers.origin ??= ORIGIN
    if (init.json !== undefined) headers['content-type'] ??= 'application/json'
    const body = init.json !== undefined ? JSON.stringify(init.json) : init.body
    // Nur was getConnInfo vom Socket liest.
    const incoming = { socket: { remoteAddress: init.ip ?? '10.0.0.1', remotePort: 1 } }
    return app.request(path, { method, headers, ...(body !== undefined && { body }) }, {
      incoming,
    } as never)
  }
  const login = (
    password = PASSWORD,
    init: { headers?: Record<string, string>; ip?: string } = {},
  ) => request('POST', '/api/login', { json: { name: 'lisa', password }, ...init })
  if (!options.loggedOut) {
    cookie = (await login()).headers.get('set-cookie')?.split(';')[0] ?? ''
  }
  function upload(content: string | Uint8Array<ArrayBuffer>, name = 'a.txt', sourceId?: string) {
    const body = new FormData()
    body.set('file', new File([content], name))
    if (sourceId !== undefined) body.set('sourceId', sourceId)
    return request('POST', `/api/notebooks/${t.notebookId}/sources`, { body })
  }
  const setCookie = (value: string) => {
    cookie = value
  }
  return { ...t, app, request, login, upload, setCookie, cookie: () => cookie }
}

async function expectError(response: Response, status: number) {
  expect(response.status).toBe(status)
  const body = (await response.json()) as { error: string }
  expect(body).toEqual({ error: expect.stringMatching(/\S/) })
  return body.error
}

async function events(response: Response): Promise<AnswerStreamEvent[]> {
  expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/)
  return (await response.text())
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const [event, data] = block.split('\n')
      const parsed = JSON.parse(data?.slice('data: '.length) ?? '')
      expect(event).toBe(`event: ${parsed.type}`)
      return parsed
    })
}

describe('Passwort', () => {
  it('prüft gegen den Hash und lehnt fremde Formate ab', async () => {
    const check = passwordCheck(passwordHash)
    expect(await check(PASSWORD)).toBe(true)
    expect(await check(`${PASSWORD} `)).toBe(false)
    expect(passwordHash).not.toContain('$')
    expect(await hashPassword(PASSWORD)).not.toBe(passwordHash)
    expect(() => passwordCheck('klartext')).toThrow(/Format/)
  })
})

describe('Login', () => {
  it('ohne Cookie ist alles außer Session und Login gesperrt', async () => {
    const t = await start({ loggedOut: true })
    expect(await (await t.request('GET', '/api/session')).json()).toEqual({
      loggedIn: false,
      user: null,
      dataFlow: null,
    })
    for (const [method, path] of [
      ['GET', '/api/notebooks'],
      ['GET', `/api/notebooks/${t.notebookId}`],
      ['GET', '/api/texts/x'],
      ['GET', '/api/versions/x/original'],
      ['GET', '/api/unbekannt'],
      ['POST', '/api/logout'],
      ['POST', `/api/chats/${t.chat.id}/questions`],
      ['DELETE', '/api/sources/x'],
    ] as const) {
      await expectError(await t.request(method, path), 401)
    }
    t.setCookie('ancs_session=erfunden')
    await expectError(await t.request('GET', '/api/notebooks'), 401)
  })

  it('setzt ein geschütztes Cookie und speichert das Token nur gehasht', async () => {
    const t = await start({ loggedOut: true })
    const response = await t.login()
    expect(await response.json()).toEqual({
      loggedIn: true,
      user: { name: 'lisa', admin: true },
      dataFlow: t.dataFlow,
    })
    const header = response.headers.get('set-cookie') ?? ''
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) {
      expect(header).toContain(part)
    }
    const token = header.split(';')[0]?.split('=')[1] as string
    expect(t.store.sessionUser(token)).toBeNull()
    t.setCookie(`ancs_session=${token}`)
    expect(await (await t.request('GET', '/api/session')).json()).toEqual({
      loggedIn: true,
      user: { name: 'lisa', admin: true },
      dataFlow: t.dataFlow,
    })

    const insecure = await start({ loggedOut: true, secureCookie: false })
    expect((await insecure.login()).headers.get('set-cookie')).not.toContain('Secure')
  })

  it('Abmelden beendet die Sitzung auf dem Server', async () => {
    const t = await start()
    const old = t.cookie()
    expect(await (await t.request('POST', '/api/logout')).json()).toEqual({
      loggedIn: false,
      user: null,
      dataFlow: null,
    })
    t.setCookie(old)
    await expectError(await t.request('GET', '/api/notebooks'), 401)
  })

  it('Sitzungen laufen ab', async () => {
    const t = await start()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31 * 24 * 60 * 60 * 1000 })
    try {
      await expectError(await t.request('GET', '/api/notebooks'), 401)
    } finally {
      vi.useRealTimers()
    }
  })

  it('begrenzt Fehlversuche je Adresse, auch gleichzeitige, und glaubt X-Forwarded-For nicht', async () => {
    const t = await start({ loggedOut: true })
    const attempts = await Promise.all(
      Array.from({ length: MAX_FAILURES + 2 }, (_, i) =>
        t.login('falsch', { headers: { 'x-forwarded-for': `1.1.1.${i}` } }),
      ),
    )
    expect(attempts.map((r) => r.status).sort()).toEqual([401, 401, 401, 401, 401, 429, 429])
    const blocked = await t.login()
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    await expectError(blocked, 429)
    expect((await t.login(PASSWORD, { ip: '10.0.0.2' })).status).toBe(200)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + WINDOW_MS + 1000 })
    try {
      expect((await t.login()).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })

  it('zählt hinter dem eigenen Proxy nur dessen Eintrag', async () => {
    const t = await start({ loggedOut: true, trustProxy: true })
    const from = (chain: string) => t.login('falsch', { headers: { 'x-forwarded-for': chain } })
    for (let i = 0; i < MAX_FAILURES; i++) await from(`9.9.9.${i}, 2.2.2.2`)
    expect((await from('8.8.8.8, 2.2.2.2')).status).toBe(429)
    expect((await from('8.8.8.8, 3.3.3.3')).status).toBe(401)
  })

  it('begrenzt Fehlversuche je Konto, auch über viele Adressen', async () => {
    const t = await start({ loggedOut: true, trustProxy: true })
    const from = (ip: string, password = 'falsch') =>
      t.login(password, { headers: { 'x-forwarded-for': ip } })
    for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) {
      expect((await from(`7.7.${i}.1`)).status).toBe(401)
    }
    expect((await from('7.7.99.1', PASSWORD)).status).toBe(429)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + WINDOW_MS + 1000 })
    try {
      expect((await from('7.7.99.1', PASSWORD)).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Impressum und Datenschutz', () => {
  const operator: Operator = {
    name: 'Erika Beispiel',
    address: 'Musterweg 1\n12345 Beispielstadt',
    email: 'erika@example.invalid',
    hoster: 'Beispiel-Hosting GmbH, Hostweg 2, 54321 Hostdorf',
  }

  it('liefert Betreiber und Datenfluss ohne Sitzung, sonst nichts', async () => {
    const t = await start({ web: true, loggedOut: true, operator })
    const response = await t.request('GET', '/api/legal')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ operator, dataFlow: t.dataFlow })
  })

  it('ohne Angaben ist der Betreiber null', async () => {
    const t = await start({ web: true, loggedOut: true })
    expect(((await (await t.request('GET', '/api/legal')).json()) as LegalView).operator).toBeNull()
  })

  it('beide Seiten öffnen per Adresse ohne Sitzung', async () => {
    const t = await start({ web: true, loggedOut: true })
    for (const path of ['/impressum', '/datenschutz']) {
      const response = await t.request('GET', path)
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('<title>')
    }
  })

  it('lässt das Anmeldelimit unberührt', async () => {
    const t = await start({ loggedOut: true, operator })
    for (let i = 0; i < MAX_FAILURES + 2; i++) await t.request('GET', '/api/legal')
    expect((await t.login()).status).toBe(200)
  })
})

describe('Betreiberangaben aus der Umgebung', () => {
  it('braucht alle vier Angaben und nennt, was fehlt', () => {
    expect(operatorFrom({ ANCS_OPERATOR_NAME: 'Erika Beispiel' }).missing).toEqual([
      'ANCS_OPERATOR_ADDRESS',
      'ANCS_OPERATOR_EMAIL',
      'ANCS_HOSTER',
    ])
    expect(operatorFrom({}).operator).toBeNull()
  })

  it('liest die Anschrift mit \\n als Zeilenumbruch', () => {
    const { operator } = operatorFrom({
      ANCS_OPERATOR_NAME: ' Erika Beispiel ',
      ANCS_OPERATOR_ADDRESS: 'Musterweg 1\\n12345 Beispielstadt',
      ANCS_OPERATOR_EMAIL: 'erika@example.invalid',
      ANCS_HOSTER: 'Beispiel-Hosting GmbH',
    })
    expect(operator).toEqual({
      name: 'Erika Beispiel',
      address: 'Musterweg 1\n12345 Beispielstadt',
      email: 'erika@example.invalid',
      hoster: 'Beispiel-Hosting GmbH',
    })
  })
})

describe('Schutz der Schnittstelle', () => {
  it('lehnt ändernde Anfragen ohne oder mit fremder Herkunft ab', async () => {
    const t = await start()
    await t.upload('Text')
    const source = t.notebook().sources[0]?.id
    for (const origin of ['https://boese.example', 'null', '', 'http://localhost.boese.example']) {
      const headers = { origin }
      await expectError(await t.request('DELETE', `/api/sources/${source}`, { headers }), 403)
      await expectError(
        await t.request('POST', '/api/login', {
          json: { name: 'lisa', password: PASSWORD },
          headers,
        }),
        403,
      )
    }
    expect(t.notebook().sources).toHaveLength(1)
    // TLS endet am Proxy: gleiches Ziel, anderes Schema.
    const headers = { origin: 'https://localhost' }
    expect((await t.request('POST', '/api/logout', { headers })).status).toBe(200)
  })

  it('prüft JSON: 400, 413, 415', async () => {
    const t = await start()
    const path = `/api/chats/${t.chat.id}/questions`
    await expectError(await t.request('POST', path, { json: { question: '  ' } }), 400)
    await expectError(await t.request('POST', path, { json: { question: 'x'.repeat(4001) } }), 400)
    await expectError(
      await t.request('POST', path, { json: { question: 'x'.repeat(70_000) } }),
      413,
    )
    const headers = { 'content-type': 'application/json' }
    await expectError(await t.request('POST', path, { body: '{', headers }), 400)
    await expectError(await t.request('POST', path, { body: '{"question":"x"}' }), 415)
  })

  it('unbekannte Pfade und IDs sind JSON-404', async () => {
    const t = await start({ web: true })
    for (const path of [
      '/api/gibtsnicht',
      '/api/notebooks/x',
      '/api/notebooks/x/chats',
      '/api/chats/x/answers',
      '/api/texts/x',
      '/api/versions/x/original',
    ]) {
      await expectError(await t.request('GET', path), 404)
    }
    await expectError(await t.request('DELETE', '/api/sources/x'), 404)
    await expectError(await t.request('POST', '/api/versions/x/retry'), 404)
    await expectError(
      await t.request('PATCH', '/api/versions/x', { json: { selected: true } }),
      404,
    )
  })

  it('zeigt bei unerwarteten Fehlern keine Interna', async () => {
    const t = await start()
    await t.upload('Text')
    await t.imports.idle()
    const version = t.notebook().sources[0]?.versions[0]
    t.files.remove(t.store.version(version?.id as string)?.hash as string)
    const error = await expectError(
      await t.request('GET', `/api/versions/${version?.id}/original`),
      500,
    )
    expect(error).not.toMatch(/ENOENT/)
    expect(t.logs.join()).toMatch(/ENOENT/)
  })
})

describe('Quellen', () => {
  it('nimmt eine Datei an und importiert sie', async () => {
    const t = await start()
    const response = await t.upload('Hallo Welt', 'Grüße aus Linz.txt')
    expect(response.status).toBe(202)
    const view = (await response.json()) as NotebookView
    expect(view.sources[0]).toMatchObject({
      title: 'Grüße aus Linz',
      versions: [{ fileName: 'Grüße aus Linz.txt', kind: 'txt', import: { status: 'wartet' } }],
    })
    await t.imports.idle()
    const after = (await (
      await t.request('GET', `/api/notebooks/${t.notebookId}`)
    ).json()) as NotebookView
    const version = after.sources[0]?.versions[0]
    expect(version).toMatchObject({ selected: true, import: { status: 'durchsuchbar' } })
    const text = await t.request('GET', `/api/texts/${version?.documentTextId}`)
    expect(await text.json()).toMatchObject({
      text: 'Hallo Welt',
      kind: 'txt',
      versionId: version?.id,
    })
  })

  it('409 bei gleichem Inhalt, auch unter anderem Namen und als Fassung', async () => {
    const t = await start()
    await t.upload('gleich')
    const source = t.notebook().sources[0]?.id as string
    expect(await expectError(await t.upload('gleich', 'b.txt'), 409)).toContain('a.txt')
    await expectError(await t.upload('gleich', 'b.txt', source), 409)
    expect((await t.upload('neu', 'a.txt', source)).status).toBe(202)
    expect(t.notebook().sources).toHaveLength(1)
    expect(t.notebook().sources[0]?.versions).toHaveLength(2)
  })

  it('lässt bei unbekannter Quelle keine Datei zurück', async () => {
    const t = await start()
    await expectError(await t.upload('x', 'x.txt', 'gibtsnicht'), 404)
    expect(readdirSync(join(t.dir, 'originals'))).toEqual([])
  })

  it('404 ohne Dateirest, wenn das Notebook während der Übertragung gelöscht wird', async () => {
    const t = await start()
    const { id } = t.store.createNotebook('Kurz', t.user.id)
    const part = '--x\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\nHallo'
    let reads = 0
    const body = new ReadableStream(
      {
        pull(controller) {
          reads++
          if (reads === 1) return controller.enqueue(new TextEncoder().encode(part))
          // Erst hier, also nach dem Anfang der Datei: Die erste Prüfung des Notebooks ist vorbei.
          expect(t.store.deleteNotebook(id)).toEqual([])
          controller.enqueue(new TextEncoder().encode('\r\n--x--\r\n'))
          controller.close()
        },
      },
      { highWaterMark: 0 },
    )
    const response = await t.app.request(
      new Request(`${ORIGIN}/api/notebooks/${id}/sources`, {
        method: 'POST',
        body,
        duplex: 'half',
        headers: {
          cookie: t.cookie(),
          origin: ORIGIN,
          // Wie im Browser. Ohne Länge liest Hono erst alles, dann prüft die Route.
          'content-length': '500',
          'content-type': 'multipart/form-data; boundary=x',
        },
      } as RequestInit),
    )
    await expectError(response, 404)
    expect(readdirSync(join(t.dir, 'originals'))).toEqual([])
  })

  it('413 bei zu großen Dateien, auch ohne Längenangabe', async () => {
    const t = await start()
    await expectError(await t.upload(new Uint8Array(MAX_FILE_BYTES + 1).fill(97)), 413)
    await expectError(await t.upload(new Uint8Array(MAX_FILE_BYTES * 2).fill(97)), 413)
    let sent = 0
    const endless = new ReadableStream({
      pull(controller) {
        sent += 1024 * 1024
        controller.enqueue(new Uint8Array(1024 * 1024))
      },
    })
    const response = await t.app.request(
      new Request(`${ORIGIN}/api/notebooks/${t.notebookId}/sources`, {
        method: 'POST',
        body: endless,
        duplex: 'half',
        headers: {
          cookie: t.cookie(),
          origin: ORIGIN,
          'content-type': 'multipart/form-data; boundary=x',
        },
      } as RequestInit),
    )
    await expectError(response, 413)
    expect(sent).toBeLessThan(MAX_FILE_BYTES + 5 * 1024 * 1024)
    expect((await t.upload(new Uint8Array(MAX_FILE_BYTES).fill(97))).status).toBe(202)
    t.imports.stop()
    await t.imports.idle()
  })

  it('erkennt den Typ am Inhalt, nicht am Namen', async () => {
    const t = await start()
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)
    await expectError(await t.upload(png, 'bild.txt'), 415)
    await expectError(await t.upload('PK\u0003\u0004', 'a.docx'), 415)
    await expectError(await t.upload('kein PDF', 'a.pdf'), 415)
    await expectError(await t.upload('', 'a.txt'), 400)
    expect((await t.upload('%PDF-1.7\n\0', 'a.txt')).status).toBe(202)
    expect(t.notebook().sources[0]?.versions[0]?.kind).toBe('pdf')
    const path = `/api/notebooks/${t.notebookId}/sources`
    await expectError(await t.request('POST', path, { json: {} }), 415)
    const noFile = new FormData()
    noFile.set('file', 'nur Text')
    await expectError(await t.request('POST', path, { body: noFile }), 400)
  })

  it('liefert das Original byteweise als Anhang, der Name kann nichts einschleusen', async () => {
    const t = await start()
    await t.upload('﻿Über', '../../"böse"\r\nX-Y: 1.txt')
    expect(readdirSync(join(t.dir, 'originals'))).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)])
    const version = t.notebook().sources[0]?.versions[0]
    const response = await t.request('GET', `/api/versions/${version?.id}/original`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new TextEncoder().encode('﻿Über'))
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename\*=UTF-8''[\w%.-]+$/,
    )
    expect(response.headers.get('x-y')).toBeNull()
  })

  it('Auswahl: erst wenn durchsuchbar, dann auch mehrere Fassungen', async () => {
    const t = await start()
    await t.upload('eins')
    const source = t.notebook().sources[0]
    const v1 = source?.versions[0]?.id
    const select = (id: string | undefined, selected: boolean) =>
      t.request('PATCH', `/api/versions/${id}`, { json: { selected } })
    await expectError(await select(v1, true), 409)
    await t.imports.idle()
    await t.upload('zwei', 'a.txt', source?.id)
    await t.imports.idle()
    const view = (await (await select(v1, true)).json()) as NotebookView
    expect(view.sources[0]?.versions.map((v) => v.selected)).toEqual([true, true])
  })

  it('Wiederholen: 202 nach einem Fehler, sonst 409', async () => {
    let down = true
    const t = await start({
      embedder: fakeEmbedder({
        before: () => {
          if (down) throw new Error('aus')
        },
      }),
    })
    await t.upload('Text')
    await t.imports.idle()
    const path = `/api/versions/${t.notebook().sources[0]?.versions[0]?.id}/retry`
    down = false
    expect((await t.request('POST', path)).status).toBe(202)
    await t.imports.idle()
    expect(t.notebook().sources[0]?.versions[0]?.import.status).toBe('durchsuchbar')
    await expectError(await t.request('POST', path), 409)
  })

  it('Löschen entfernt Datei, Text und Passagen, die Antwort bleibt', async () => {
    const t = await start()
    await t.upload('Urlaub sind 30 Tage.')
    await t.imports.idle()
    const source = t.notebook().sources[0]
    const textId = source?.versions[0]?.documentTextId
    const ask = `/api/chats/${t.chat.id}/questions`
    await (await t.request('POST', ask, { json: { question: 'Urlaub?' } })).text()

    const view = await (await t.request('DELETE', `/api/sources/${source?.id}`)).json()
    expect(view).toMatchObject({ sources: [] })
    expect(readdirSync(join(t.dir, 'originals'))).toEqual([])
    await expectError(await t.request('GET', `/api/texts/${textId}`), 404)
    expect(t.store.snapshot(t.notebookId, 'fake').passages).toEqual([])
    const answers = (await (
      await t.request('GET', `/api/chats/${t.chat.id}/answers`)
    ).json()) as AnswerView[]
    expect(answers[0]?.segments[0]?.citations[0]).toMatchObject({
      documentTextId: null,
      quoted: 'Urlaub sind 30 Tage.',
    })
    expect((await t.upload('Urlaub sind 30 Tage.')).status).toBe(202)
  })
})

describe('Fragen per SSE', () => {
  it('streamt start, text, status, final; Zeilenumbrüche bleiben erhalten', async () => {
    const t = await start()
    await t.upload('Urlaub:\r\n30 Tage.')
    await t.imports.idle()
    const path = `/api/chats/${t.chat.id}`
    const list = await events(
      await t.request('POST', `${path}/questions`, { json: { question: ' Urlaub? ' } }),
    )
    expect(list.map((e) => e.type)).toEqual(['start', 'text', 'status', 'final'])
    expect(list[1]).toEqual({ type: 'text', text: 'Urlaub:\r\n30 Tage.\n\n' })
    expect(list[3]).toMatchObject({ answer: { status: 'fertig', question: 'Urlaub?' } })
    const final = list[3]?.type === 'final' ? list[3].answer : null
    expect(await (await t.request('GET', `${path}/answers`)).json()).toEqual([final])
  })

  it('meldet Suchausfall und leeren Bestand als getrennte Zustände', async () => {
    let down = false
    const t = await start({
      embedder: fakeEmbedder({
        before: () => {
          if (down) throw new Error('aus')
        },
      }),
    })
    const ask = async () => {
      const path = `/api/chats/${t.chat.id}/questions`
      const last = (await events(await t.request('POST', path, { json: { question: 'x' } }))).at(-1)
      return last?.type === 'final' ? last.answer : null
    }
    const empty = await ask()
    await t.upload('Text')
    await t.imports.idle()
    down = true
    t.store.keywordHits = () => {
      throw new Error('aus')
    }
    const failed = await ask()
    expect([empty?.searchStatus, failed?.searchStatus]).toEqual(['leer', 'fehler'])
    expect(empty?.error).not.toBe(failed?.error)
  })

  it('bricht das Modell ab, wenn der Client den Strom schließt', async () => {
    const model = scriptedModel([{ type: 'text', text: 'Halb' }, () => new Promise(() => {})])
    const t = await start({ model })
    await t.upload('Text')
    await t.imports.idle()
    const response = await t.request('POST', `/api/chats/${t.chat.id}/questions`, {
      json: { question: 'x' },
    })
    const reader = response.body?.getReader()
    await reader?.read()
    await reader?.read()
    await reader?.cancel()
    await vi.waitFor(() =>
      expect(t.store.answers(t.chat.id)[0]).toMatchObject({
        status: 'unvollstaendig',
        segments: [{ text: 'Halb' }],
      }),
    )
  })
})

describe('Oberfläche', () => {
  it('liefert Dateien und Startseite mit Sicherheitsheadern, ohne Login', async () => {
    const t = await start({ web: true, loggedOut: true })
    for (const path of ['/', '/quelle/1']) {
      const response = await t.request('GET', path)
      expect(await response.text()).toContain('TegridyData')
      expect(response.headers.get('cache-control')).toBe('no-cache')
      const csp = response.headers.get('content-security-policy')
      expect(csp).toContain("default-src 'self'")
      expect(csp).toContain("worker-src 'self'")
      expect(csp).toContain("frame-ancestors 'none'")
      expect(csp).not.toContain('unsafe-inline')
    }
    const worker = await t.request('GET', '/assets/pdf.worker-abc.mjs')
    expect(worker.headers.get('content-type')).toMatch(/javascript/)
    expect(worker.headers.get('cache-control')).toContain('immutable')
    await expectError(await t.request('GET', '/assets/fehlt.js'), 404)
    await expectError(await t.request('GET', '/..%2f..%2foriginals%2fx.txt'), 404)
  })
})

describe('Notebooks', () => {
  it('legt an, benennt um und löscht, nur nicht das letzte', async () => {
    const t = await start()
    const first = `/api/notebooks/${t.notebookId}`
    await expectError(await t.request('DELETE', first), 409)

    const created = await t.request('POST', '/api/notebooks', {
      json: { name: '  Ver\u202ekauf ' },
    })
    expect(created.status).toBe(201)
    const notebook = (await created.json()) as NotebookView
    expect(notebook).toMatchObject({ name: 'Verkauf', revision: 0, sources: [] })

    const renamed = await t.request('PATCH', `/api/notebooks/${notebook.id}`, {
      json: { name: 'Vertrieb' },
    })
    expect(((await renamed.json()) as NotebookView).name).toBe('Vertrieb')

    await t.upload('Text')
    await t.imports.idle()
    const deleted = await t.request('DELETE', first)
    expect(((await deleted.json()) as NotebookView[]).map((n) => n.id)).toEqual([notebook.id])
    expect(readdirSync(join(t.dir, 'originals'))).toEqual([])
    await expectError(await t.request('GET', first), 404)
    await expectError(await t.request('DELETE', first), 404)
  })

  it('lehnt leere, unsichtbare und zu lange Namen ab', async () => {
    const t = await start()
    for (const name of ['', '  ', '\u200b\u202e', 'x'.repeat(101), 7]) {
      await expectError(await t.request('POST', '/api/notebooks', { json: { name } }), 400)
    }
    await expectError(await t.request('PATCH', '/api/notebooks/x', { json: { name: 'a' } }), 404)
  })

  it('verlangt Login und eigene Herkunft', async () => {
    const t = await start()
    const json = { name: 'a' }
    const headers = { origin: 'https://fremd.example' }
    await expectError(await t.request('POST', '/api/notebooks', { json, headers }), 403)
    t.setCookie('')
    await expectError(await t.request('POST', '/api/notebooks', { json }), 401)
    await expectError(await t.request('DELETE', `/api/notebooks/${t.notebookId}`), 401)
  })
})

it('entscheidet einen Vorschlag „neue Fassung“ genau einmal', async () => {
  const t = await start()
  await t.upload('Der Preis beträgt 54 Euro im Monat.', 'Preise.txt')
  await t.upload('Der Preis beträgt 62 Euro im Monat.', 'Preise v2.txt')
  await t.imports.idle()
  const path = `/api/sources/${t.notebook().sources[1]?.id}/suggestion`
  await expectError(await t.request('POST', path, { json: {} }), 400)
  const accepted = await t.request('POST', path, { json: { accept: true } })
  expect(((await accepted.json()) as NotebookView).sources).toHaveLength(1)
  await expectError(await t.request('POST', path, { json: { accept: true } }), 404)
  const rest = `/api/sources/${t.notebook().sources[0]?.id}/suggestion`
  await expectError(await t.request('POST', rest, { json: { accept: false } }), 409)
})
