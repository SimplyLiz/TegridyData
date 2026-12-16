import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['{src,experiments,evals,web,e2e-live}/**/*.test.{ts,tsx}'],
  },
})
