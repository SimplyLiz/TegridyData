import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { ask, createNotebook, deleteNotebook, login, upload } from './app.ts'

test('bei einer langen Antwort bleibt die Frage im Bild', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 300 })
  await login(page)
  await createNotebook(page, `Lange Antwort ${randomUUID().slice(0, 8)}`)
  const lines = Array.from({ length: 60 }, (_, i) => `Wartung Punkt ${i + 1}: Anlage prüfen.`)
  await upload(page, 'wartung.txt', lines.join('\n\n'))

  for (const text of ['Was gehört zur Wartung?', 'Welche Anlage wird geprüft?']) {
    const answer = await ask(page, text)
    await expect(answer.getByText(/^Fertig/)).toBeAttached()
    // Nur der Mock antwortet sicher länger als das Fenster; ein Modell wählt die Länge selbst.
    if (!process.env.E2E_BASE_URL) {
      expect((await answer.boundingBox())?.height).toBeGreaterThan(300)
    }
    await expect(answer.getByRole('heading', { name: text })).toBeInViewport({ ratio: 1 })
  }
  await deleteNotebook(page)
})
