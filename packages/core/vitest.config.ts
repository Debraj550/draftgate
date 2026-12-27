import { defineConfig } from 'vitest/config'

// Every test has its own repository, and spends nearly all its time waiting for git.
export default defineConfig({
  test: { sequence: { concurrent: true }, maxConcurrency: 8, testTimeout: 30_000 },
})
