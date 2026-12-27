import '@fontsource-variable/instrument-sans'
import './style.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app'
import { takeToken } from './live'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App token={takeToken()} />
  </StrictMode>,
)
