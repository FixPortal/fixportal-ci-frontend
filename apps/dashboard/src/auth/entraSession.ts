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
  signIn(): Promise<void>
  signOut(): Promise<void>
  getToken(): Promise<string>
}

const ADMIN_ROLE = 'CiAdmin'
const EXPIRED = 'Your sign-in has expired. Sign out, then sign in again.'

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
  let account: AccountInfo | null = null
  try {
    const result = await msal.handleRedirectPromise()
    if (result?.account) msal.setActiveAccount(result.account)
    // Active account only: MSAL clears it when that account signs out, whereas
    // getAllAccounts()[0] could pick up another cached account and sign the page in as it.
    account = msal.getActiveAccount()
  } catch (error) {
    // A cancelled or declined sign-in rejects here. Stay signed out rather than
    // fall back to the cached account: that would load as admin, fail to get a
    // token and redirect straight back to Microsoft.
    console.error('Microsoft sign-in did not complete', error)
  }
  const roles = account?.idTokenClaims?.roles
  const isAdmin = Array.isArray(roles) && roles.includes(ADMIN_ROLE)

  // One redirect for every caller that fails together; the rest would otherwise
  // throw interaction_in_progress.
  let redirect: Promise<void> | null = null
  let redirectAborted = false

  return {
    isAdmin,
    username: account?.username ?? null,
    signIn: async () => {
      try {
        await msal.loginRedirect({ ...request, prompt: 'select_account' })
      } catch (error) {
        console.error('Microsoft sign-in redirect failed', error)
        throw error
      }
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
        // Never reset: the board polls, and a reset would redirect the user repeatedly.
        redirect ??= msal
          .acquireTokenRedirect({ ...request, account })
          .catch((redirectError: unknown) => {
            console.error('Microsoft token redirect failed', redirectError)
            redirectAborted = true
          })
        await redirect
        throw redirectAborted ? new Error(EXPIRED) : error
      }
    },
  }
}
