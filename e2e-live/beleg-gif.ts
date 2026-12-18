/**
 * Nimmt das Gleiten beim Öffnen und Schließen eines Belegs als GIF auf (gegen den Mock).
 * Aufruf: BELEG_BASE_URL=http://127.0.0.1:5183 pnpm exec tsx e2e-live/beleg-gif.ts
 * Optional: BELEG_RATE=0.5 verlangsamt die Animationen nur in der Aufnahme.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'
import { ask, createNotebook, login, upload } from '../e2e/app.ts'

const baseURL = process.env.BELEG_BASE_URL ?? 'http://127.0.0.1:5183'
const rate = Number(process.env.BELEG_RATE ?? '1')
const ZIEL = process.env.BELEG_OUT ?? '/tmp/beleg-gleiten.gif'
const TMP = join(tmpdir(), 'beleg-gif')
rmSync(TMP, { recursive: true, force: true })
mkdirSync(TMP, { recursive: true })

const tStart = Date.now()
const browser = await chromium.launch()
const context = await browser.newContext({
  baseURL,
  locale: 'de-DE',
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: TMP, size: { width: 1280, height: 800 } },
})
const page = await context.newPage()
// Vorbereitung ohne Aufnahmewirkung: das Video wird später vorn abgeschnitten.
await login(page)
await createNotebook(page, 'Gestaltete Antwort')
await upload(
  page,
  'preise.md',
  '# Norvelt Monitor\n\n**Stand:** 2026\n\n- Der Standardtarif kostet 62 € netto.\n- Die SMS ist enthalten.',
)
const answer = await ask(page, 'Standardtarif !sprachmodell !gestaltet')
await expect(answer.getByRole('heading', { name: 'Kurz gesagt' })).toBeVisible()
const belege = answer.getByRole('button', { name: /^Beleg \d/ })
await expect(belege.first()).toBeVisible()
if (rate !== 1) {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Animation.enable')
  await cdp.send('Animation.setPlaybackRate', { playbackRate: rate })
}
const t0 = Date.now()
await sleep(1500)
const mal = async (i: number) => {
  await belege.nth(i).click()
  await expect(page.getByTestId('mark').first()).toBeInViewport()
  await sleep(1800)
}
await mal(0)
await page.getByRole('button', { name: 'Schließen' }).click()
await sleep(1500)
await mal(Math.min(1, (await belege.count()) - 1))
await page.keyboard.press('Escape')
await sleep(1500)
console.log('Aufnahme ab Vorbereitung-Ende, Sekunden:', (Date.now() - t0) / 1000)
await context.close()
await browser.close()

const video = readdirSync(TMP).find((n) => n.endsWith('.webm'))
if (!video) throw new Error('keine Aufnahme')
renameSync(join(TMP, video), join(TMP, 'a.webm'))
const start = String((t0 - tStart) / 1000 - 0.3)
execFileSync(
  'ffmpeg',
  [
    '-y',
    ...(start ? ['-ss', start] : []),
    '-i',
    join(TMP, 'a.webm'),
    '-vf',
    'fps=24,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    '-loop',
    '0',
    ZIEL,
  ],
  { stdio: 'ignore' },
)
console.log(join(TMP, 'a.webm'))
