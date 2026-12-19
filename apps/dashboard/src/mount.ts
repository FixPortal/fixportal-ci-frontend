import type { AdminSession } from './auth/entraSession'

const DEADLINE_MS = 3000

/**
 * Render once when start settles in time. If it has not settled by the deadline
 * (MSAL's token exchange has none of its own), render the public board, then render
 * again with the session if one arrives late.
 */
export function mountWithDeadline(
  start: () => Promise<AdminSession | null>,
  render: (session: AdminSession | null) => void,
  deadlineMs = DEADLINE_MS,
): void {
  let renderedPublic = false
  const timer = setTimeout(() => {
    renderedPublic = true
    render(null)
  }, deadlineMs)

  start()
    .catch((error: unknown) => {
      console.error('Microsoft sign-in could not start; showing the public board', error)
      return null
    })
    .then((session) => {
      clearTimeout(timer)
      // A late "no session" changes nothing the public board is not already showing.
      if (!renderedPublic || session) render(session)
    })
    .catch((error: unknown) => {
      console.error('The board could not render', error)
    })
}
