import { defineConfig } from '@playwright/test'

/**
 * Ohne E2E_BASE_URL läuft der Produktionsbuild gegen den Mock. Gegen einen echten Server:
 * E2E_BASE_URL=http://127.0.0.1:4173 E2E_USER=… E2E_PASSWORD=… pnpm e2e
 */
const external = process.env.E2E_BASE_URL
const baseURL = external ?? 'http://127.0.0.1:5183'

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'node_modules/.cache/playwright',
  workers: 1,
  timeout: external ? 300_000 : 120_000,
  // Ein echtes Modell braucht für eine Antwort oft länger als 15 s, besonders mit nur einem Slot.
  expect: { timeout: external ? 90_000 : 15_000 },
  use: { baseURL, locale: 'de-DE', viewport: { width: 1360, height: 850 } },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  ...(external
    ? {}
    : {
        webServer: {
          command: 'pnpm web:build && pnpm exec vite preview',
          url: baseURL,
          env: { ANCS_MOCK: '1' },
          reuseExistingServer: false,
        },
      }),
})
