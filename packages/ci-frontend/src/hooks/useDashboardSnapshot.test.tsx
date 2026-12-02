// src/hooks/useDashboardSnapshot.test.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CiConfigProvider } from '../CiConfigContext'
import type { CiConfig } from '../CiConfigContext'
import { CiAdminProvider } from '../CiAdminContext'
import { useDashboardSnapshot } from './useDashboardSnapshot'
import type { DashboardSnapshot } from '../api/types'

function snapshotFor(org: string): DashboardSnapshot {
  return {
    org,
    refreshedAt: '2026-07-16T10:00:00Z',
    repositories: [],
    summary: [],
    lastMergedPr: null,
  }
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function wrapperFor(client: QueryClient, config: CiConfig, isAdmin = false) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <CiConfigProvider value={config}>
        <CiAdminProvider value={isAdmin}>{children}</CiAdminProvider>
      </CiConfigProvider>
    </QueryClientProvider>
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('useDashboardSnapshot focus freshness', () => {
  it('reuses fresh data on focus but refetches after 15s before the polling interval', async () => {
    vi.useFakeTimers()
    let calls = 0
    const fetchSpy = vi.fn(async () => {
      calls += 1
      return jsonResponse(snapshotFor(`org-${calls}`))
    })
    vi.stubGlobal('fetch', fetchSpy)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const board = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, { apiBase: 'https://focus.example' }),
    })
    try {
      await vi.waitFor(() => {
        expect(board.result.current.data?.org).toBe('org-1')
      })
      await act(async () => {
        focusManager.setFocused(false)
        await vi.advanceTimersByTimeAsync(10_000)
        focusManager.setFocused(true)
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(board.result.current.data?.org).toBe('org-1')

      await act(async () => {
        focusManager.setFocused(false)
        await vi.advanceTimersByTimeAsync(6_000)
        focusManager.setFocused(true)
        await vi.advanceTimersByTimeAsync(0)
      })
      await vi.waitFor(() => {
        expect(board.result.current.data?.org).toBe('org-2')
      })
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    } finally {
      board.unmount()
      client.clear()
      focusManager.setFocused()
      vi.useRealTimers()
    }
  })
})

it.each([false, true])(
  'aborts the superseded built-in %s-admin URL and retains B after late A',
  async (admin) => {
    const urlFor = (name: string) =>
      admin ? `https://${name}.example/admin` : `https://${name}.example/api/dashboard/snapshot`
    let config: CiConfig = { apiBase: 'https://a.example', adminSnapshotUrl: urlFor('a') }
    let signalA: AbortSignal | undefined
    let resolveA: ((response: Response) => void) | undefined
    const fetchSpy = vi.fn((url: string, init?: RequestInit) => {
      if (url === urlFor('a')) {
        signalA = init?.signal ?? undefined
        // Deliberately ignore abort and settle late: stale transport completion must not win.
        return new Promise<Response>((resolve) => {
          resolveA = resolve
        })
      }
      return Promise.resolve(jsonResponse(snapshotFor('org-b')))
    })
    vi.stubGlobal('fetch', fetchSpy)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    function Wrapper({ children }: { children: ReactNode }) {
      return wrapperFor(client, config, admin)({ children })
    }
    const board = renderHook(() => useDashboardSnapshot(), { wrapper: Wrapper })
    try {
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1)
      })
      expect(signalA).toBeInstanceOf(AbortSignal)
      expect(signalA?.aborted).toBe(false)
      config = { apiBase: 'https://b.example', adminSnapshotUrl: urlFor('b') }
      board.rerender()
      await waitFor(() => {
        expect(board.result.current.data?.org).toBe('org-b')
      })
      expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([urlFor('a'), urlFor('b')])
      expect(signalA?.aborted).toBe(true)

      await act(async () => {
        resolveA?.(jsonResponse(snapshotFor('org-a')))
      })
      expect(board.result.current.data?.org).toBe('org-b')
      expect(client.getQueryData(['dashboard-snapshot', urlFor('a')])).toBeUndefined()
      expect(client.getQueryData<DashboardSnapshot>(['dashboard-snapshot', urlFor('b')])?.org).toBe(
        'org-b',
      )
    } finally {
      board.unmount()
      client.clear()
    }
  },
)

it.each([false, true])(
  'aborts the pending built-in request when its %s-admin board unmounts',
  async (admin) => {
    let signal: AbortSignal | undefined
    const fetchSpy = vi.fn((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener(
          'abort',
          () => {
            reject(new DOMException('Aborted', 'AbortError'))
          },
          {
            once: true,
          },
        )
      })
    })
    vi.stubGlobal('fetch', fetchSpy)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const board = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        {
          apiBase: 'https://public.example',
          adminSnapshotUrl: 'https://admin.example/snapshot',
        },
        admin,
      ),
    })
    try {
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1)
      })
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        admin ? 'https://admin.example/snapshot' : 'https://public.example/api/dashboard/snapshot',
      )
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal?.aborted).toBe(false)
      const key = [
        'dashboard-snapshot',
        admin ? 'https://admin.example/snapshot' : 'https://public.example/api/dashboard/snapshot',
      ]
      expect(client.getQueryState(key)).toMatchObject({ fetchStatus: 'fetching', data: undefined })

      board.unmount()

      expect(signal?.aborted).toBe(true)
      await waitFor(() => {
        expect(client.getQueryState(key)).toMatchObject({ fetchStatus: 'idle', data: undefined })
      })
    } finally {
      board.unmount()
      client.clear()
    }
  },
)

describe('useDashboardSnapshot cache-key isolation', () => {
  it('keeps two guest boards with distinct fetchers on separate cache rows when neither supplies a cache key', async () => {
    const client = new QueryClient()
    const { result: boardA } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, {
        apiBase: '',
        snapshotFetcher: async () => snapshotFor('org-a'),
      }),
    })
    const { result: boardB } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, {
        apiBase: '',
        snapshotFetcher: async () => snapshotFor('org-b'),
      }),
    })

    await waitFor(() => {
      expect(boardA.current.data).not.toBeUndefined()
    })
    await waitFor(() => {
      expect(boardB.current.data).not.toBeUndefined()
    })

    expect(boardA.current.data?.org).toBe('org-a')
    expect(boardB.current.data?.org).toBe('org-b')
  })

  it('keeps two co-hosted boards with distinct fetchers on separate cache rows under one shared QueryClient', async () => {
    // Both hooks share a single QueryClient (simulating two boards mounted under
    // the same host app), each with its own snapshotFetcher and a distinct
    // snapshotCacheKey — the guard useDashboardSnapshot.ts:19-51 folds in so the
    // two boards' cache rows don't alias.
    const client = new QueryClient()
    const { result: boardA } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, {
        apiBase: '',
        snapshotFetcher: async () => snapshotFor('org-a'),
        snapshotCacheKey: 'board-a',
      }),
    })
    const { result: boardB } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, {
        apiBase: '',
        snapshotFetcher: async () => snapshotFor('org-b'),
        snapshotCacheKey: 'board-b',
      }),
    })

    await waitFor(() => {
      expect(boardA.current.data).not.toBeUndefined()
    })
    await waitFor(() => {
      expect(boardB.current.data).not.toBeUndefined()
    })

    expect(boardA.current.data?.org).toBe('org-a')
    expect(boardB.current.data?.org).toBe('org-b')
  })
})

describe('useDashboardSnapshot URL branches', () => {
  it('prefers the admin snapshot fetcher when both admin sources are configured', async () => {
    const fetcher = vi.fn().mockResolvedValue(snapshotFor('fetcher'))
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(snapshotFor('url')))
    vi.stubGlobal('fetch', fetchSpy)
    const client = new QueryClient()
    const { result } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        {
          apiBase: '',
          adminSnapshotFetcher: fetcher,
          adminSnapshotUrl: 'https://admin.example/snapshot',
        },
        true,
      ),
    })

    await waitFor(() => {
      expect(result.current.data).not.toBeUndefined()
    })
    expect(result.current.data?.org).toBe('fetcher')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetches adminSnapshotUrl directly when the viewer is admin and no adminSnapshotFetcher is set', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(snapshotFor('admin-org')))
    vi.stubGlobal('fetch', fetchSpy)
    const client = new QueryClient()
    const { result } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        { apiBase: '', adminSnapshotUrl: 'https://admin.example/snapshot' },
        true,
      ),
    })

    await waitFor(() => {
      expect(result.current.data).not.toBeUndefined()
    })
    expect(result.current.data?.org).toBe('admin-org')
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://admin.example/snapshot',
      expect.objectContaining({ signal: expect.anything() as unknown }),
    )
  })

  it('falls back to apiBase + /api/dashboard/snapshot (trailing slash stripped) when no fetcher/URL is configured', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(snapshotFor('default-org')))
    vi.stubGlobal('fetch', fetchSpy)
    const client = new QueryClient()
    const { result } = renderHook(() => useDashboardSnapshot(), {
      // Trailing slash on apiBase exercises the .replace(/\/$/, '') strip at
      // useDashboardSnapshot.ts:33 in the same assertion.
      wrapper: wrapperFor(client, { apiBase: 'https://ci.example/' }, false),
    })

    await waitFor(() => {
      expect(result.current.data).not.toBeUndefined()
    })
    expect(result.current.data?.org).toBe('default-org')
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://ci.example/api/dashboard/snapshot',
      expect.objectContaining({ signal: expect.anything() as unknown }),
    )
  })
})

describe('useDashboardSnapshot admin cache-key isolation', () => {
  it('keeps two admin boards with distinct fetchers on separate cache rows when neither supplies a cache key', async () => {
    const client = new QueryClient()
    const { result: boardA } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        { apiBase: '', adminSnapshotFetcher: async () => snapshotFor('org-a') },
        true,
      ),
    })
    const { result: boardB } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        { apiBase: '', adminSnapshotFetcher: async () => snapshotFor('org-b') },
        true,
      ),
    })

    await waitFor(() => {
      expect(boardA.current.data).not.toBeUndefined()
    })
    await waitFor(() => {
      expect(boardB.current.data).not.toBeUndefined()
    })

    expect(boardA.current.data?.org).toBe('org-a')
    expect(boardB.current.data?.org).toBe('org-b')
  })

  it('keeps two admin boards with distinct fetchers on separate cache rows under one shared QueryClient', async () => {
    const client = new QueryClient()
    const { result: boardA } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        {
          apiBase: '',
          adminSnapshotFetcher: async () => snapshotFor('org-a'),
          adminSnapshotCacheKey: 'board-a',
        },
        true,
      ),
    })
    const { result: boardB } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        {
          apiBase: '',
          adminSnapshotFetcher: async () => snapshotFor('org-b'),
          adminSnapshotCacheKey: 'board-b',
        },
        true,
      ),
    })

    await waitFor(() => {
      expect(boardA.current.data).not.toBeUndefined()
    })
    await waitFor(() => {
      expect(boardB.current.data).not.toBeUndefined()
    })

    expect(boardA.current.data?.org).toBe('org-a')
    expect(boardB.current.data?.org).toBe('org-b')
  })
})

describe('useDashboardSnapshot custom-fetcher validation', () => {
  // Custom fetchers resolve straight from the host's backend and used to bypass
  // parseDashboardSnapshot entirely. A malformed payload must fail the query
  // here rather than reaching the render seam (CiBoardContent would throw on
  // e.g. repositories: [null]).
  const malformed = { repositories: [null] } as unknown as DashboardSnapshot

  it('rejects a malformed payload from a guest snapshotFetcher instead of resolving it', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, { apiBase: '', snapshotFetcher: async () => malformed }, false),
    })

    await waitFor(() => {
      expect(result.current.status).toBe('error')
    })
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.data).toBeUndefined()
  })

  it('rejects a malformed payload from an adminSnapshotFetcher instead of resolving it', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(
        client,
        { apiBase: '', adminSnapshotFetcher: async () => malformed },
        true,
      ),
    })

    await waitFor(() => {
      expect(result.current.status).toBe('error')
    })
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.data).toBeUndefined()
  })

  it('passes a null custom-fetcher result through as the "no snapshot yet" state', async () => {
    const client = new QueryClient()
    const { result } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, { apiBase: '', snapshotFetcher: async () => null }, false),
    })

    await waitFor(() => {
      expect(result.current.status).toBe('success')
    })
    expect(result.current.data).toBeNull()
  })
})

describe('useDashboardSnapshot polling', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([false, true])('refetches on the 30s interval when hidden=%s', async (hidden) => {
    vi.useFakeTimers()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible')
    let calls = 0
    const fetchSpy = vi.fn().mockImplementation(async () => {
      calls += 1
      return jsonResponse(snapshotFor(`org-${calls}`))
    })
    vi.stubGlobal('fetch', fetchSpy)
    const client = new QueryClient()
    const { result } = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, { apiBase: 'https://ci.example' }, false),
    })

    await vi.waitFor(() => {
      expect(result.current.data).not.toBeUndefined()
    })
    expect(calls).toBe(1)

    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => {
      expect(calls).toBe(2)
    })
    expect(result.current.data?.org).toBe('org-2')
  })

  it('separates two boards that share one fetcher only by their explicit cache keys', async () => {
    // One fetcher identity for both boards: the fetcher cannot tell the rows apart, so
    // only snapshotCacheKey can. Ignoring it collapses them into a single cache row.
    const client = new QueryClient()
    const sharedFetcher = vi.fn(async () => snapshotFor('shared'))
    const boardA = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, {
        apiBase: '',
        snapshotFetcher: sharedFetcher,
        snapshotCacheKey: 'board-a',
      }),
    })
    const boardB = renderHook(() => useDashboardSnapshot(), {
      wrapper: wrapperFor(client, {
        apiBase: '',
        snapshotFetcher: sharedFetcher,
        snapshotCacheKey: 'board-b',
      }),
    })
    await waitFor(() => {
      expect(boardA.result.current.data).not.toBeUndefined()
    })
    await waitFor(() => {
      expect(boardB.result.current.data).not.toBeUndefined()
    })
    expect(sharedFetcher).toHaveBeenCalledTimes(2)
    expect(client.getQueryCache().findAll({ queryKey: ['dashboard-snapshot'] })).toHaveLength(2)
  })
})
