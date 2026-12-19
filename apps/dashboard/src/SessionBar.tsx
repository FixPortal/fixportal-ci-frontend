import { useState } from 'react'
import type { AdminSession } from './auth/entraSession'

export function SessionBar({ session }: Readonly<{ session: AdminSession }>) {
  const [signInFailed, setSignInFailed] = useState(false)
  const signedIn = session.username !== null

  const signIn = async () => {
    setSignInFailed(false)
    try {
      await session.signIn()
    } catch {
      // The session has already logged the cause.
      setSignInFailed(true)
    }
  }

  return (
    <div className="session-bar">
      {signedIn ? (
        <>
          <span className="session-bar__user">{session.username}</span>
          {!session.isAdmin && (
            <span className="session-bar__note">This account can&apos;t administer the board.</span>
          )}
          <button
            type="button"
            className="session-bar__button"
            onClick={() => void session.signOut()}
          >
            Sign out
          </button>
        </>
      ) : (
        <>
          {signInFailed && (
            <span role="alert" className="session-bar__error">
              Sign-in could not start. Reload the page and try again.
            </span>
          )}
          <button type="button" className="session-bar__button" onClick={() => void signIn()}>
            Sign in
          </button>
        </>
      )}
    </div>
  )
}
