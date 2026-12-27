import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Reduced motion shows the whole demo at once, so tests do not wait for it to play.
window.matchMedia = vi.fn((query: string) => ({ matches: true, media: query }) as MediaQueryList)
afterEach(cleanup)
