import type { AdminSession } from './auth/entraSession'

export function SessionBar({ session }: Readonly<{ session: AdminSession }>) {
  const signedIn = session.username !== null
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
        <button
          type="button"
          className="session-bar__button"
          onClick={() => {
            session.signIn()
          }}
        >
          Sign in
        </button>
      )}
    </div>
  )
}
