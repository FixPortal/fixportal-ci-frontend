import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => {
  class InteractionRequiredAuthError extends Error {}
  class AuthError extends Error {
    errorCode: string
    constructor(errorCode: string) {
      super(errorCode)
      this.errorCode = errorCode
    }
  }
  const calls: string[] = []
  const state = {
    account: null as null | { username: string; idTokenClaims?: { roles?: string[] } },
    handleRedirect: (): Promise<unknown> => Promise.resolve(null),
    // An account is cached but was never made active (for example, after another account signed out).
    cachedOnly: false,
  }
  const instance = {
    initialize: vi.fn(() => {
      calls.push('initialize')
      return Promise.resolve()
    }),
    handleRedirectPromise: vi.fn(() => {
      calls.push('handleRedirectPromise')
      return state.handleRedirect()
    }),
    setActiveAccount: vi.fn(),
    getActiveAccount: vi.fn(() => (state.cachedOnly ? null : state.account)),
    getAllAccounts: vi.fn(() => (state.account ? [state.account] : [])),
    acquireTokenSilent: vi.fn(),
    acquireTokenRedirect: vi.fn(() => Promise.resolve()),
    loginRedirect: vi.fn(() => Promise.resolve()),
    clearCache: vi.fn(() => Promise.resolve()),
  }
  const ctor = vi.fn()
  const interactionRequired = (): Error => new InteractionRequiredAuthError('x')
  return {
    interactionRequired,
    InteractionRequiredAuthError,
    AuthError,
    calls,
    state,
    instance,
    ctor,
  }
})

vi.mock('@azure/msal-browser', () => ({
  InteractionRequiredAuthError: m.InteractionRequiredAuthError,
  AuthError: m.AuthError,
  CacheLookupPolicy: { AccessTokenAndRefreshToken: 3 },
  PublicClientApplication: function (config: unknown) {
    m.ctor(config)
    return m.instance
  },
}))

import { startEntraSession } from './entraSession'

const config = { tenantId: 'tenant', clientId: 'client', scope: 'api://client/access_as_user' }

beforeEach(() => {
  vi.clearAllMocks()
  m.calls.length = 0
  m.state.account = null
  m.state.cachedOnly = false
  m.state.handleRedirect = () => Promise.resolve(null)
})

describe('startEntraSession', () => {
  it('configures authority and redirect, and initialises before draining the redirect', async () => {
    await startEntraSession(config)
    expect(m.ctor.mock.calls[0]?.[0]).toMatchObject({
      auth: {
        clientId: 'client',
        authority: 'https://login.microsoftonline.com/tenant',
        redirectUri: `${window.location.origin}/auth`,
      },
    })
    expect(m.calls).toEqual(['initialize', 'handleRedirectPromise'])
  })

  it('yields a signed-out session when the redirect promise rejects', async () => {
    m.state.handleRedirect = () => Promise.reject(new Error('access_denied'))
    const session = await startEntraSession(config)
    expect(session.username).toBeNull()
    expect(session.isAdmin).toBe(false)
  })

  it.each([
    [['CiAdmin'], true],
    [['Other'], false],
    [undefined, false],
  ])('isAdmin for roles %j is %s', async (roles, expected) => {
    m.state.account = { username: 'a@b.c', idTokenClaims: { roles } }
    const session = await startEntraSession(config)
    expect(session.username).toBe('a@b.c')
    expect(session.isAdmin).toBe(expected)
  })

  it('does not trust a cached admin account when the redirect rejects, and logs why', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    m.state.account = { username: 'a@b.c', idTokenClaims: { roles: ['CiAdmin'] } }
    m.state.handleRedirect = () => Promise.reject(new Error('access_denied'))
    const session = await startEntraSession(config)
    expect(session.username).toBeNull()
    expect(session.isAdmin).toBe(false)
    await expect(session.getToken()).rejects.toThrow()
    expect(m.instance.acquireTokenRedirect).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('stays signed out for a cached account that is not the active one', async () => {
    m.state.account = { username: 'a@b.c', idTokenClaims: { roles: ['CiAdmin'] } }
    m.state.cachedOnly = true
    const session = await startEntraSession(config)
    expect(session.username).toBeNull()
    expect(session.isAdmin).toBe(false)
  })

  it('signIn rejects and logs when the redirect cannot start', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    m.instance.loginRedirect.mockRejectedValueOnce(new Error('blocked'))
    const session = await startEntraSession(config)
    await expect(session.signIn()).rejects.toThrow('blocked')
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('signOut clears only this account and reloads', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    m.state.account = { username: 'a@b.c', idTokenClaims: { roles: ['CiAdmin'] } }
    const session = await startEntraSession(config)
    await session.signOut()
    expect(m.instance.clearCache).toHaveBeenCalledWith({ account: m.state.account })
    expect(reload).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('signIn asks Microsoft to choose the account, with the API scope', async () => {
    const session = await startEntraSession(config)
    await session.signIn()
    expect(m.instance.loginRedirect).toHaveBeenCalledWith({
      scopes: [config.scope],
      prompt: 'select_account',
    })
  })
})

describe('getToken', () => {
  async function signedIn() {
    m.state.account = { username: 'a@b.c', idTokenClaims: { roles: ['CiAdmin'] } }
    return startEntraSession(config)
  }

  it('reads the access token, then refresh token, cache', async () => {
    m.instance.acquireTokenSilent.mockResolvedValue({ accessToken: 'tok' })
    const session = await signedIn()
    await expect(session.getToken()).resolves.toBe('tok')
    expect(m.instance.acquireTokenSilent).toHaveBeenCalledWith(
      expect.objectContaining({ cacheLookupPolicy: 3, scopes: [config.scope] }),
    )
  })

  it.each([
    ['InteractionRequiredAuthError', () => m.interactionRequired()],
    ['AuthError invalid_grant', () => new m.AuthError('invalid_grant')],
  ])('redirects exactly once for %s even with two callers', async (_name, make) => {
    m.instance.acquireTokenSilent.mockRejectedValue(make())
    const session = await signedIn()
    const results = await Promise.allSettled([session.getToken(), session.getToken()])
    expect(results.every((r) => r.status === 'rejected')).toBe(true)
    expect(m.instance.acquireTokenRedirect).toHaveBeenCalledTimes(1)
  })

  it('after an aborted redirect throws a plain expiry error, logs, and does not redirect again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    m.instance.acquireTokenSilent.mockRejectedValue(m.interactionRequired())
    m.instance.acquireTokenRedirect.mockRejectedValue(new Error('interaction_in_progress'))
    const session = await signedIn()
    const expired = 'Your sign-in has expired. Sign out, then sign in again.'
    await expect(session.getToken()).rejects.toThrow(expired)
    await expect(session.getToken()).rejects.toThrow()
    expect(m.instance.acquireTokenRedirect).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('rethrows any other error without a redirect', async () => {
    m.instance.acquireTokenSilent.mockRejectedValue(new m.AuthError('network_error'))
    const session = await signedIn()
    await expect(session.getToken()).rejects.toThrow('network_error')
    expect(m.instance.acquireTokenRedirect).not.toHaveBeenCalled()
  })
})
