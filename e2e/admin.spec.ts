import { expect, type Page, test } from '@playwright/test'
import type { UsageView } from '../src/shared/admin.ts'
import { CHAT_URL } from './app.ts'

test.skip(
  Boolean(process.env.E2E_BASE_URL) && process.env.E2E_ADMIN !== '1',
  'Gegen einen echten Server braucht es ein Admin-Konto in E2E_USER und E2E_ADMIN=1.',
)

const password = process.env.E2E_PASSWORD ?? 'mock'
const mock = !process.env.E2E_BASE_URL

async function login(page: Page) {
  await page.getByLabel('Name', { exact: true }).fill(process.env.E2E_USER ?? 'mock')
  await page.getByLabel('Passwort', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Anmelden' }).click()
}

async function adminLogin(page: Page, value = password) {
  await page.getByLabel('Passwort bestätigen').fill(value)
  await page.getByRole('button', { name: 'Anmelden' }).click()
}

async function openAdmin(page: Page) {
  await page.goto('/admin')
  await login(page)
  await adminLogin(page)
  await expect(page.getByRole('heading', { name: 'API-Schlüssel' })).toBeVisible()
}

const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate<number>('document.documentElement.scrollWidth - innerWidth'))
    .toBeLessThanOrEqual(0)

test('eigener Login, Entwurf bleibt beim Wechsel erhalten', async ({ page }) => {
  await page.goto('/')
  await login(page)
  const question = page.getByLabel('Frage an die ausgewählten Quellen')
  await question.fill('Halb fertige Frage')
  await page.getByRole('link', { name: 'Admin' }).click()
  await expect(page).toHaveURL(/\/admin$/)

  await adminLogin(page, 'falsch')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByLabel('Passwort bestätigen')).toBeFocused()
  await adminLogin(page)
  await expect(page.getByRole('heading', { name: 'Token-Verbrauch' })).toBeVisible()

  await page.getByRole('link', { name: 'Zurück zum Notebook' }).click()
  await expect(question).toHaveValue('Halb fertige Frage')
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'API-Schlüssel' })).toBeVisible()

  await page.getByRole('button', { name: 'Admin abmelden' }).click()
  await expect(page.getByLabel('Passwort bestätigen')).toBeFocused()
  await page.reload()
  await expect(page.getByLabel('Passwort bestätigen')).toBeVisible()
})

test('Schlüssel anlegen, testen, nicht bearbeiten, löschen', async ({ page }) => {
  test.skip(!mock, 'Ändert Schlüssel, läuft deshalb nur gegen den Mock.')
  await openAdmin(page)
  const card = page.getByRole('region', { name: 'Anthropic' })
  const secret = 'attrappe-kein-echter-schluessel-abgelehnt-WXYZ'
  const field = card.getByLabel('Schlüssel für Anthropic')

  await field.fill('zu kurz')
  await card.getByRole('button', { name: 'Speichern' }).click()
  await expect(card.getByRole('alert')).toBeVisible()
  await expect(field).toHaveValue('')
  await expect(field).toBeFocused()

  await field.fill(secret)
  await card.getByRole('button', { name: 'Speichern' }).click()
  await expect(card.getByText('…WXYZ')).toBeVisible()
  await expect(card.getByRole('status')).toHaveText('Schlüssel gespeichert.')
  await expect(card.getByRole('heading')).toBeFocused()
  await expect(card.locator('input, textarea, [contenteditable]')).toHaveCount(0)
  expect(await page.content()).not.toContain(secret)
  await page.reload()
  await expect(card.getByText('…WXYZ')).toBeVisible()
  await expect(card.locator('input, textarea, [contenteditable]')).toHaveCount(0)

  await card.getByRole('button', { name: 'testen' }).click()
  await expect(card.getByRole('status')).toHaveText('Der Anbieter lehnt den Schlüssel ab.')

  const remove = card.getByRole('button', { name: 'Anthropic-Schlüssel löschen' })
  await remove.click()
  await expect(card.getByRole('button', { name: 'Behalten' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(remove).toBeFocused()
  await remove.click()
  await card.getByRole('button', { name: 'Endgültig löschen' }).click()
  await expect(field).toBeVisible()
  await expect(card.getByRole('status')).toHaveText('Schlüssel gelöscht.')
})

test('abgelaufene Admin-Session führt zurück zum Admin-Login', async ({ page }) => {
  test.skip(!mock, 'Braucht den Sonderfall des Mocks.')
  await openAdmin(page)
  const card = page.getByRole('region', { name: 'OpenAI' })
  await card.getByLabel('Schlüssel für OpenAI').fill('attrappe-ablauf-attrappe')
  await card.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText('Die Admin-Sitzung ist abgelaufen.')).toBeVisible()
  await expect(page.getByLabel('Passwort bestätigen')).toBeFocused()
})

test('ein Konto ohne Admin-Recht kommt nicht hinein', async ({ page }) => {
  await page.route('**/api/admin/session', (route) =>
    route.fulfill({ json: { enabled: false, loggedIn: false } }),
  )
  await page.goto('/admin')
  await login(page)
  await expect(page.getByText('Dein Konto hat keinen Zugang')).toBeVisible()
  await expect(page.getByLabel('Passwort bestätigen')).toHaveCount(0)
})

test('fehlender Hauptschlüssel und nicht lesbarer Schlüssel', async ({ page }) => {
  await page.route('**/api/admin/keys', (route) =>
    route.fulfill({
      json: {
        storable: false,
        keys: [
          {
            id: 'k',
            provider: 'anthropic',
            last4: 'WXYZ',
            createdAt: '2026-12-01T10:00:00Z',
            readable: false,
          },
        ],
      },
    }),
  )
  await openAdmin(page)
  await expect(page.getByText('Schlüssel lassen sich gerade nicht speichern.')).toBeVisible()
  const card = page.getByRole('region', { name: 'Anthropic' })
  await expect(card.getByText('nicht entschlüsseln')).toBeVisible()
  await expect(card.getByRole('button', { name: 'testen' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'OpenAI' }).locator('input')).toHaveCount(0)
})

test('Zeitraum wechseln, Diagramm per Tastatur, schmal ohne seitliches Scrollen', async ({
  page,
}) => {
  test.skip(!mock, 'Prüft die Beispieldaten des Mocks.')
  await openAdmin(page)
  const usage = page.getByRole('region', { name: 'Token-Verbrauch' })
  const providers = usage.getByRole('list', { name: 'Kosten nach Anbieter' }).getByRole('listitem')
  await expect(providers.filter({ hasText: 'Ollama' })).toContainText('kostenlos')
  await expect(providers.filter({ hasText: 'Anthropic' })).toContainText(/mindestens [\d.,]+ \$/)
  const chart = usage.getByRole('slider')
  await expect(chart).toHaveAttribute('aria-valuemax', '30')
  await usage.getByRole('button', { name: '90 Tage' }).click()
  await expect(chart).toHaveAttribute('aria-valuemax', '90')
  await expect(usage.getByRole('button', { name: '90 Tage' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await chart.focus()
  const before = await chart.getAttribute('aria-valuetext')
  await page.keyboard.press('ArrowLeft')
  await expect(chart).toHaveAttribute('aria-valuenow', '89')
  await expect(chart).not.toHaveAttribute('aria-valuetext', before ?? '')
  await expect(usage.locator('.chart-tip')).toBeVisible()

  await page.setViewportSize({ width: 375, height: 800 })
  await noSideScroll(page)
  await usage.getByText('Als Tabelle').click()
  await noSideScroll(page)
})

test('überholte Antworten und leerer Zeitraum', async ({ page }) => {
  const empty = (days: 7 | 30 | 90): UsageView => ({
    days,
    total: {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
      incomplete: false,
    },
    providers: [],
    groups: [],
    perDay: [],
  })
  let release = () => {}
  const slow = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/admin/usage?days=*', async (route) => {
    const days = Number(new URL(route.request().url()).searchParams.get('days')) as 7 | 30 | 90
    if (days === 90) await slow
    // Die abgebrochene Anfrage nimmt keine Antwort mehr an.
    await route.fulfill({ json: empty(days) }).catch(() => {})
  })
  await openAdmin(page)
  const usage = page.getByRole('region', { name: 'Token-Verbrauch' })
  await expect(usage.getByText('Kein Verbrauch in den letzten 30 Tagen.')).toBeVisible()
  await usage.getByRole('button', { name: '90 Tage' }).click()
  await usage.getByRole('button', { name: '7 Tage' }).click()
  await expect(usage.getByText('Kein Verbrauch in den letzten 7 Tagen.')).toBeVisible()
  release()
  await page.waitForTimeout(300)
  await expect(usage.getByText('Kein Verbrauch in den letzten 7 Tagen.')).toBeVisible()
})

test('Zurück und Vor wechseln zwischen Notebook und Admin', async ({ page }) => {
  await page.goto('/')
  await login(page)
  await expect(page).toHaveURL(CHAT_URL)
  const notebook = page.url()
  await page.getByRole('link', { name: 'Admin' }).click()
  await expect(page).toHaveURL(/\/admin$/)
  await page.goBack()
  await expect(page).toHaveURL(notebook)
  await page.goForward()
  await expect(page.getByLabel('Passwort bestätigen')).toBeVisible()
  await expect(page).toHaveURL(/\/admin$/)
})
