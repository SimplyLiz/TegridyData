/**
 * Nimmt die dreiminütige Tour als GIF auf (README, docs/user/images/tour.gif).
 *
 * Aufruf: TOUR_BASE_URL=http://127.0.0.1:4191 TOUR_USER=… TOUR_PASSWORD=… pnpm tour:gif
 * Erwartet einen laufenden Demo-Server mit dem Novara-Notebook, startet selbst keinen.
 * Braucht ffmpeg im Pfad (oder FFMPEG=/Pfad/zu/ffmpeg). Das Passwort wird nie ausgegeben.
 * Der Zustand bleibt, wie er war: Die Quelle „Verbindliche Klarstellung“ wird wieder angehakt.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'

const baseURL = process.env.TOUR_BASE_URL ?? 'http://127.0.0.1:4191'
const user = process.env.TOUR_USER
const password = process.env.TOUR_PASSWORD
if (!user || !password) {
  console.error('Aufruf: TOUR_USER=… TOUR_PASSWORD=… [TOUR_BASE_URL=…] pnpm tour:gif')
  process.exit(2)
}
const ZIEL = join(import.meta.dirname, '..', 'docs', 'user', 'images', 'tour.gif')
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg'
const TMP = join(tmpdir(), 'tour-gif')
const KLARSTELLUNG = 'Verbindliche Klarstellung durchsuchen'

/** Pause, damit man auf dem GIF mitlesen kann. */
const lesen = (ms = 2000) => sleep(ms * 1.25)

rmSync(TMP, { recursive: true, force: true })
mkdirSync(TMP, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({
  baseURL,
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: TMP, size: { width: 1280, height: 800 } },
})
const page = await context.newPage()
const klarstellung = page.getByRole('checkbox', { name: KLARSTELLUNG })

try {
  // 1. Anmelden, Novara mit Quellen und Chat.
  await page.goto('/')
  await page.getByLabel('Name', { exact: true }).fill(user)
  await page.getByLabel('Passwort', { exact: true }).fill(password)
  await lesen(800)
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await expect(page.getByRole('button', { name: /^Chat: / })).toBeVisible()
  await lesen(2500)

  // 2. Beleg anklicken: Original öffnet mit markierter Stelle.
  const antwort = page.getByRole('article').first()
  await antwort.scrollIntoViewIfNeeded()
  await lesen(1500)
  await antwort
    .getByRole('list', { name: 'Belege', exact: true })
    .getByRole('button')
    .first()
    .click()
  await expect(page.getByTestId('mark').first()).toBeInViewport({ timeout: 30_000 })
  await lesen(3000)
  await page.getByRole('button', { name: 'Schließen' }).click()
  await lesen(1500)

  // 3. Konflikte: 54 € gegen 62 €, geklärt durch die verbindliche Klarstellung.
  await page.getByRole('button', { name: /^Konflikte/ }).click()
  const uebersicht = page.getByRole('region', { name: 'Konflikte im Notebook' })
  await expect(uebersicht).toBeVisible()
  await lesen(2500)
  await uebersicht
    .getByRole('listitem')
    .filter({ hasText: '62 Euro netto pro Organisation' })
    .getByRole('button', { name: 'Ansehen' })
    .click()
  await expect(page.getByText('Warum der Konflikt aufgelöst ist')).toBeVisible()
  await lesen(3500)
  await page.getByRole('button', { name: 'Zurück' }).click()
  await expect(uebersicht).toBeVisible()
  await lesen(1000)

  // 4. Klarstellung abwählen: der Konflikt ist wieder offen. Danach wieder anhaken.
  await klarstellung.uncheck()
  await expect(uebersicht.getByText('Die Quellen widersprechen sich')).toBeVisible()
  await lesen(3000)
  await klarstellung.check()
  await expect(uebersicht.getByText('Konflikt aufgelöst')).toBeVisible()
  await lesen(2000)

  // 5. Zurück zur Unterhaltung, Antwort auf die Japan-Frage ohne erfundene Zahl.
  await page.getByRole('button', { name: 'Zur Unterhaltung' }).click()
  const japan = page.getByRole('heading', { name: /Japan/ }).first()
  await japan.scrollIntoViewIfNeeded()
  await lesen(3500)
} finally {
  // Das Video steht erst nach dem Schließen auf der Platte. Haken immer zurücksetzen.
  if (await klarstellung.isVisible().catch(() => false)) await klarstellung.check().catch(() => {})
  await context.close()
  await browser.close()
}

const video = readdirSync(TMP).find((name) => name.endsWith('.webm'))
if (!video) throw new Error('keine Aufnahme entstanden')
const quelle = join(TMP, 'tour.webm')
renameSync(join(TMP, video), quelle)
mkdirSync(join(ZIEL, '..'), { recursive: true })
execFileSync(
  FFMPEG,
  [
    '-y',
    '-i',
    quelle,
    '-vf',
    'fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    '-loop',
    '0',
    ZIEL,
  ],
  { stdio: 'ignore' },
)
console.log(`${ZIEL}: ${(statSync(ZIEL).size / 1e6).toFixed(1)} MB`)
