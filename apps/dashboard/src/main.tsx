import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Tokens come from the library's own published set, not the private house design
// system, so that a clone of this repo builds for anyone — the dashboard app is
// the reference consumer of the same public package an external user installs.
// dashboard.css carries the IBM Plex @font-face block (fonts preloaded from
// public/fonts/ via index.html); board.css must come last (its token contract).
import '@fix-portal/ci-frontend/tokens.css'
import './dashboard.css'
import '@fix-portal/ci-frontend/board.css'
import { App } from './App'
import { fetchAuthConfig } from './auth/authConfig'
import type { AdminSession } from './auth/entraSession'
import { mountWithDeadline } from './mount'

const root = document.getElementById('root')
if (!root) throw new Error('Root element #root not found')
const container = root

async function start(): Promise<AdminSession | null> {
  const config = await fetchAuthConfig(import.meta.env.VITE_CI_API_BASE ?? '')
  if (!config) return null
  try {
    // Loaded only when sign-in is on, so the stock build ships MSAL as a lazy chunk.
    const { startEntraSession } = await import('./auth/entraSession')
    return await startEntraSession(config)
  } catch (error) {
    console.error('Microsoft sign-in could not start; showing the public board', error)
    return null
  }
}

const reactRoot = createRoot(container)
mountWithDeadline(start, (session) => {
  reactRoot.render(
    <StrictMode>
      <App session={session} />
    </StrictMode>,
  )
})
