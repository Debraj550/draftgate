import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Relative, so the same build works at a domain root, on GitHub Pages and from the CLI.
  base: './',
  plugins: [react()],
  // The CLI's content security policy does not allow fonts inside the CSS.
  build: { assetsInlineLimit: 0 },
  test: { environment: 'jsdom', setupFiles: './test/setup.ts' },
})
