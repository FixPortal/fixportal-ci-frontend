import {
  AuthError,
  CacheLookupPolicy,
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from '@azure/msal-browser'
import type { AuthConfig } from './authConfig'

export interface AdminSession {
  /** Null when signed out. */
  username: string | null
  /** The id token's roles include CiAdmin. The backend still enforces it. */
  isAdmin: boolean
  signIn(): void
  signOut(): Promise<void>
  getToken(): Promise<string>
}

const ADMIN_ROLE = 'CiAdmin'

function needsInteraction(error: unknown): boolean {
  return (
    error instanceof InteractionRequiredAuthError ||
    (error instanceof AuthError && error.errorCode === 'invalid_grant')
  )
}

export async function startEntraSession(config: AuthConfig): Promise<AdminSession> {
  const msal = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      redirectUri: `${window.location.origin}/auth`,
    },
    cache: { cacheLocation: 'localStorage' },
  })
  const request = { scopes: [config.scope] }

  await msal.initialize()
  try {
    const result = await msal.handleRedirectPromise()
    if (result?.account) msal.setActiveAccount(result.account)
  } catch {
    // A cancelled or declined sign-in rejects here; the public board still works.
  }

  const account: AccountInfo | null = msal.getActiveAccount() ?? msal.getAllAccounts()[0] ?? null
  const roles = account?.idTokenClaims?.roles
  const isAdmin = Array.isArray(roles) && roles.includes(ADMIN_ROLE)

  // One redirect for every caller that fails together; the rest would otherwise
  // throw interaction_in_progress.
  let redirect: Promise<void> | null = null

  return {
    isAdmin,
    username: account?.username ?? null,
    signIn: () => {
      msal.loginRedirect(request).catch(() => {
        /* redirect aborted */
      })
    },
    signOut: async () => {
      await msal.clearCache(account ? { account } : undefined)
      window.location.reload()
    },
    getToken: async () => {
      if (!account) throw new Error('Not signed in')
      try {
        const result = await msal.acquireTokenSilent({
          ...request,
          account,
          cacheLookupPolicy: CacheLookupPolicy.AccessTokenAndRefreshToken,
        })
        return result.accessToken
      } catch (error) {
        if (!needsInteraction(error)) throw error
        redirect ??= msal.acquireTokenRedirect({ ...request, account }).catch(() => {
          /* interaction_in_progress or aborted; the page reloads after a real redirect */
        })
        await redirect
        throw error
      }
    },
  }
}
