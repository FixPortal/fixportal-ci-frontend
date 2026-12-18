import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import type { AdminSession } from './auth/entraSession'

interface CapturedBoardProps {
  adminSignal: boolean
  apiBase: string
  adminSnapshotFetcher?: unknown
  mergeFetcher?: unknown
  logo?: unknown
  footerSlot?: unknown
  storageNamespace?: string
  repositoryScope?: string
}

const { captureBoardProps } = vi.hoisted(() => ({
  captureBoardProps: vi.fn<(props: CapturedBoardProps) => void>(),
}))

vi.mock('@fix-portal/ci-frontend', () => ({
  CiBoard: (props: CapturedBoardProps) => {
    captureBoardProps(props)
    return (
      <output>
        {String(props.adminSignal)}
        <span data-testid="api-base">{props.apiBase}</span>
      </output>
    )
  },
}))

afterEach(() => {
  cleanup()
  captureBoardProps.mockClear()
  signIn.mockClear()
  signOut.mockClear()
  vi.restoreAllMocks()
  localStorage.clear()
  window.history.pushState({}, '', '/')
})

it.each([false, true])('omits privileged snapshot sources for standalone admin=%s', (admin) => {
  window.history.pushState({}, '', admin ? '/?admin=true' : '/')
  render(<App session={null} />)
  expect(captureBoardProps).toHaveBeenCalled()
  for (const [props] of captureBoardProps.mock.calls) {
    expect(props.adminSignal).toBe(admin)
    expect(props).not.toHaveProperty('adminSnapshotUrl')
    expect(props).not.toHaveProperty('adminSnapshotFetcher')
  }
})

describe('App admin state startup', () => {
  it.each([
    [
      'stored admin state',
      true,
      () => {
        localStorage.setItem('ci:admin', 'true')
      },
    ],
    [
      'admin URL parameter',
      true,
      () => {
        window.history.pushState({}, '', '/?admin=true')
      },
    ],
    [
      'denied localStorage read',
      false,
      () =>
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new DOMException('denied', 'SecurityError')
        }),
    ],
    [
      'denied localStorage write',
      false,
      () => {
        window.history.pushState({}, '', '/?admin=true')
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('denied', 'SecurityError')
        })
      },
    ],
  ] as const)('passes %s to CiBoard', (_scenario, expected, arrange) => {
    arrange()
    render(<App session={null} />)
    expect(screen.getByText(String(expected))).toBeTruthy()
  })
})

describe('App API base URL wiring', () => {
  // apiBase is read from import.meta.env at module scope, so each case must
  // re-import the module after stubbing the env var to observe its effect.
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('passes the configured VITE_CI_API_BASE through to CiBoard', async () => {
    vi.stubEnv('VITE_CI_API_BASE', 'https://ci-backend.example.com')
    vi.resetModules()
    const { App: StubbedApp } = await import('./App')
    render(<StubbedApp session={null} />)
    expect(screen.getByTestId('api-base').textContent).toBe('https://ci-backend.example.com')
  })

  it('defaults to the same-origin empty string when VITE_CI_API_BASE is unset', async () => {
    vi.stubEnv('VITE_CI_API_BASE', undefined)
    vi.resetModules()
    const { App: StubbedApp } = await import('./App')
    render(<StubbedApp session={null} />)
    expect(screen.getByTestId('api-base').textContent).toBe('')
  })
})

const signIn = vi.fn()
const signOut = vi.fn(() => Promise.resolve())

function makeSession(overrides: Partial<AdminSession> = {}): AdminSession {
  return {
    username: null,
    isAdmin: false,
    signIn,
    signOut,
    getToken: vi.fn(() => Promise.resolve('tok')),
    ...overrides,
  }
}

function lastProps(): CapturedBoardProps {
  const calls = captureBoardProps.mock.calls
  return calls[calls.length - 1]![0]
}

describe('App with a sign-in session', () => {
  it('signed out: guest board and a Sign in button that calls signIn', () => {
    window.history.pushState({}, '', '/?admin=true')
    const session = makeSession()
    render(<App session={session} />)
    expect(lastProps().adminSignal).toBe(false)
    expect(lastProps().adminSnapshotFetcher).toBeUndefined()
    expect(lastProps().mergeFetcher).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(signIn).toHaveBeenCalledTimes(1)
  })

  it('admin: admin board with both fetchers and a Sign out button', () => {
    const session = makeSession({ username: 'a@b.c', isAdmin: true })
    render(<App session={session} />)
    expect(lastProps().adminSignal).toBe(true)
    expect(lastProps().adminSnapshotFetcher).toBeTypeOf('function')
    expect(lastProps().mergeFetcher).toBeTypeOf('function')
    expect(screen.getByText('a@b.c')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })

  it('signed in without the role: guest board and an explanation', () => {
    render(<App session={makeSession({ username: 'a@b.c', isAdmin: false })} />)
    expect(lastProps().adminSignal).toBe(false)
    expect(lastProps().adminSnapshotFetcher).toBeUndefined()
    expect(screen.getByText("This account can't administer the board.")).toBeTruthy()
  })
})

describe('App IDE embed', () => {
  const postMessage = vi.fn()

  afterEach(() => {
    vi.unstubAllGlobals()
    postMessage.mockReset()
  })

  it('hides the brand, drops the footer, namespaces storage and follows the bridge', () => {
    let listener: ((event: MessageEvent) => void) | undefined
    vi.stubGlobal('chrome', {
      webview: {
        postMessage,
        addEventListener: (_kind: string, next: (event: MessageEvent) => void) => {
          listener = next
        },
        removeEventListener: vi.fn(),
      },
    })
    window.history.pushState({}, '', '/?embed=fixportal-ide')
    render(<App session={makeSession()} />)

    const props = lastProps()
    expect(props.storageNamespace).toBe('fixportal-ide-embed')
    const logo = render(<>{props.logo}</>).container.firstElementChild
    expect(logo?.className).toBe('sr-only')
    expect(logo?.textContent).toBe('CI dashboard')
    expect(render(<>{props.footerSlot}</>).container.childNodes).toHaveLength(0)
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({
      kind: 'partner.ready',
      payload: { connection: 'Ready' },
    })
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()

    act(() => {
      listener?.({
        data: {
          contractVersion: '1.0',
          kind: 'host.context',
          payload: { contextMode: 0, context: { repository: 'o/r' } },
        },
      } as MessageEvent)
    })
    expect(lastProps().repositoryScope).toBe('o/r')
  })
})
