import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'
import { expect, type Page } from '@playwright/test'

/** Erst mit dem Chat steht die Adresse fest: Die App ergänzt ihn per `replace`. */
export const CHAT_URL = /\/n\/[^/]+\/c\/[^/]+$/

export async function login(page: Page, path = '/') {
  await page.goto(path)
  await page.getByLabel('Name', { exact: true }).fill(process.env.E2E_USER ?? 'mock')
  await page.getByLabel('Passwort', { exact: true }).fill(process.env.E2E_PASSWORD ?? 'mock')
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await expect(chatMenu(page)).toBeVisible()
  await expect(page).toHaveURL(CHAT_URL)
}

export const menu = (page: Page) => page.getByRole('button', { name: /^Notebook: / })
export const chatMenu = (page: Page) => page.getByRole('button', { name: /^Chat: / })
export const sources = (page: Page) => page.getByRole('region', { name: 'Quellen' })
export const question = (page: Page) => page.getByLabel('Frage an die ausgewählten Quellen')

export async function createNotebook(page: Page, name: string) {
  await menu(page).click()
  await page.getByRole('button', { name: 'Neues Notebook' }).click()
  await page.getByLabel('Name des neuen Notebooks').fill(name)
  await page.keyboard.press('Enter')
  await expect(menu(page)).toHaveText(`Notebook: ${name}`)
  await expect(page).toHaveURL(CHAT_URL)
}

export async function switchTo(page: Page, name: string) {
  await menu(page).click()
  await page.getByRole('link', { name, exact: true }).click()
  await expect(menu(page)).toHaveText(`Notebook: ${name}`)
}

export async function deleteNotebook(page: Page) {
  await menu(page).click()
  await page.getByRole('button', { name: 'Löschen', exact: true }).click()
  await page.getByRole('button', { name: 'Endgültig löschen' }).click()
}

export async function upload(page: Page, name: string, content: string | Buffer) {
  const file = { name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) }
  await page.getByTestId('upload').setInputFiles(file)
  const title = name.replace(/\.[^.]+$/, '')
  const box = sources(page).getByRole('checkbox', { name: `${title} durchsuchen` })
  await expect(box).toBeChecked({ timeout: 60_000 })
}

export async function ask(page: Page, text: string) {
  await question(page).fill(text)
  await page.getByRole('button', { name: 'Fragen', exact: true }).click()
  return page.getByRole('article').filter({ hasText: text })
}

/** Kleinste gültige DOCX-Datei: ein Absatz je Eintrag, `level` macht ihn zur Überschrift. */
export function docx(paragraphs: { text: string; level?: number }[]): Buffer {
  const main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const pkg = 'http://schemas.openxmlformats.org/package/2006'
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const word = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
  const levels = [1, 2, 3]
  const body = paragraphs
    .map(({ text, level }) => {
      const style = level ? `<w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>` : ''
      return `<w:p>${style}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
    })
    .join('')
  const styles = levels
    .map((n) => {
      const outline = `<w:pPr><w:outlineLvl w:val="${n - 1}"/></w:pPr>`
      return `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/>${outline}</w:style>`
    })
    .join('')
  return zip({
    '[Content_Types].xml': `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${word}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${word}.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
    'word/document.xml': `<w:document xmlns:w="${main}"><w:body>${body}</w:body></w:document>`,
    'word/styles.xml': `<w:styles xmlns:w="${main}">${styles}</w:styles>`,
  })
}

function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const path = Buffer.from(name)
    const data = Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`)
    // Version, Schalter, Verfahren (0: unkomprimiert), Zeit, Datum 1.1.1980, Prüfsumme, Längen.
    const shared = Buffer.alloc(26)
    shared.writeUInt16LE(20, 0)
    shared.writeUInt16LE(0x21, 8)
    shared.writeUInt32LE(crc32(data), 10)
    shared.writeUInt32LE(data.length, 14)
    shared.writeUInt32LE(data.length, 18)
    shared.writeUInt16LE(path.length, 22)
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), shared, path, data])
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    central.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00'), shared, tail, path]))
    locals.push(local)
    offset += local.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(central.length, 8)
  end.writeUInt16LE(central.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const novaraFolder = new URL('../demo/novara/', import.meta.url)
const novaraFiles = ['01_Initial', '02_Live_Uploads'].flatMap((folder) =>
  readdirSync(new URL(folder, novaraFolder)).map((name) => ({
    name,
    path: fileURLToPath(new URL(`${folder}/${name}`, novaraFolder)),
  })),
)

/** Datei des Demo-Pakets nach ihrer Nummer, etwa „08“. */
export function novara(number: string): { name: string; path: string } {
  const file = novaraFiles.find(({ name }) => name.startsWith(`${number}_`))
  if (!file) throw new Error(`demo/novara hat keine Datei ${number}`)
  return file
}

/** Eintrag einer Quelle in der Liste, gefunden über ihr Häkchen. */
export const sourceItem = (page: Page, title: string) =>
  sources(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('checkbox', { name: `${title} durchsuchen` }) })

/** Lädt Dateien des Demo-Pakets als eigene Quellen und wartet, bis ihr Wissen abgeglichen ist. */
export async function uploadNovara(page: Page, ...numbers: string[]) {
  const reconciled = sources(page).getByText('Durchsuchbar, Wissen erschlossen')
  const before = await reconciled.count()
  await page.getByTestId('upload').setInputFiles(numbers.map((number) => novara(number).path))
  await expect(reconciled).toHaveCount(before + numbers.length, { timeout: 60_000 })
}

/** Lädt eine Datei als neue Fassung der Quelle und wartet, bis ihr Wissen abgeglichen ist. */
export async function uploadVersion(page: Page, title: string, number: string, newTitle: string) {
  await sources(page)
    .getByRole('button', { name: `Aktionen für ${title}` })
    .click()
  const chooser = page.waitForEvent('filechooser')
  await sources(page).getByRole('button', { name: 'Neue Fassung hochladen' }).click()
  await (await chooser).setFiles(novara(number).path)
  const item = sourceItem(page, newTitle)
  await expect(item.getByText('Durchsuchbar, Wissen erschlossen')).toBeVisible({ timeout: 60_000 })
  await expect(item.getByRole('checkbox', { name: `${newTitle} durchsuchen` })).toBeChecked()
}

export async function openConflicts(page: Page) {
  await page.getByRole('button', { name: /^Konflikte/ }).click()
  const overview = page.getByRole('region', { name: 'Konflikte im Notebook' })
  await expect(overview).toBeVisible()
  return overview
}
