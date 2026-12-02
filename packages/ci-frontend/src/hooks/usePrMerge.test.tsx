import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import { CiConfigProvider } from '../CiConfigContext'
import { usePrMerge } from './usePrMerge'
import type { MergeResult } from '../api/mergePullRequest'

function wrapperWith(mergeFetcher: (repo: string, n: number) => Promise<MergeResult>) {
  const queryClient = new QueryClient()
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <CiConfigProvider value={{ apiBase: '', mergeFetcher }}>{children}</CiConfigProvider>
    </QueryClientProvider>
  )
  return { wrapper, invalidateSpy }
}

const ok: MergeResult = { ok: true, sha: 'abc' }

test('mergeOne merges via the configured fetcher and invalidates the snapshot query', async () => {
  const mergeFetcher = vi.fn().mockResolvedValue(ok)
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() => result.current.mergeOne('repo-a', 7, 'sha-7'))
  expect(mergeFetcher).toHaveBeenCalledWith('repo-a', 7, 'sha-7')
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['dashboard-snapshot'] })
  expect(result.current.merging.size).toBe(0)
  expect(result.current.errors.size).toBe(0)
})

test('mergeOne surfaces a scoped failure and refreshes the snapshot on 409', async () => {
  const mergeFetcher = vi.fn().mockResolvedValue({
    ok: false,
    status: 409,
    message: 'Pull request is not mergeable',
  } satisfies MergeResult)
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() => result.current.mergeOne('repo-a', 7, 'sha-7'))
  expect(result.current.errors.get('repo-a')).toBe('Pull request is not mergeable')
  expect(result.current.merging.size).toBe(0)
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['dashboard-snapshot'] })
  act(() => {
    result.current.dismissError('repo-a')
  })
  expect(result.current.errors.size).toBe(0)
})

test('mergeAll merges in order and invalidates once', async () => {
  const calls: number[] = []
  const mergeFetcher = vi.fn().mockImplementation(async (_repo: string, n: number) => {
    calls.push(n)
    return ok
  })
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() =>
    result.current.mergeAll(
      'repo-a',
      [3, 1, 2].map((n) => ({ number: n, headSha: `sha-${n}` })),
    ),
  )
  expect(calls).toEqual([3, 1, 2])
  expect(result.current.errors.size).toBe(0)
  expect(invalidateSpy).toHaveBeenCalledTimes(1)
})

test('mergeAll stops on the first failure and reports progress', async () => {
  const mergeFetcher = vi
    .fn()
    .mockResolvedValueOnce(ok)
    .mockResolvedValueOnce({
      ok: false,
      status: 409,
      message: 'not mergeable',
    } satisfies MergeResult)
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() =>
    result.current.mergeAll(
      'repo-a',
      [3, 9, 4].map((n) => ({ number: n, headSha: `sha-${n}` })),
    ),
  )
  expect(mergeFetcher).toHaveBeenCalledTimes(2) // #4 never attempted
  expect(result.current.errors.get('repo-a')).toBe('Merged 1 of 3; failed on #9: not mergeable')
  expect(invalidateSpy).toHaveBeenCalledTimes(1) // the one success still refreshes
})

test('mergeAll refreshes when the first merge fails', async () => {
  const mergeFetcher = vi
    .fn()
    .mockResolvedValue({ ok: false, status: 409, message: 'not mergeable' } satisfies MergeResult)
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() =>
    result.current.mergeAll(
      'repo-a',
      [3, 9].map((n) => ({ number: n, headSha: `sha-${n}` })),
    ),
  )
  expect(result.current.errors.get('repo-a')).toBe('Merged 0 of 2; failed on #3: not mergeable')
  expect(invalidateSpy).toHaveBeenCalledTimes(1)
})

test('mergeOne surfaces a configured fetcher rejection and releases the re-entrancy guard', async () => {
  let rejectMerge!: (error: Error) => void
  const { wrapper, invalidateSpy } = wrapperWith(
    vi.fn().mockImplementation(
      () =>
        new Promise<MergeResult>((_, reject) => {
          rejectMerge = reject
        }),
    ),
  )
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  let merge!: Promise<void>
  act(() => {
    merge = result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  expect(result.current.merging.has('repo-a#7')).toBe(true)
  await act(async () => {
    rejectMerge(new Error('network failed'))
    await merge
  })
  expect(result.current.merging.size).toBe(0)
  expect(result.current.errors.get('repo-a')).toBe('network failed')
  expect(invalidateSpy).not.toHaveBeenCalled()
})

test('mergeAll surfaces a configured fetcher rejection and refreshes earlier successes', async () => {
  const mergeFetcher = vi
    .fn()
    .mockResolvedValueOnce(ok)
    .mockRejectedValueOnce(new Error('network failed'))
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() =>
    result.current.mergeAll(
      'repo-a',
      [7, 8].map((n) => ({ number: n, headSha: `sha-${n}` })),
    ),
  )
  expect(result.current.merging.size).toBe(0)
  expect(result.current.merged.has('repo-a#7')).toBe(true)
  expect(result.current.errors.get('repo-a')).toBe('Merged 1 of 2; failed on #8: network failed')
  expect(invalidateSpy).toHaveBeenCalledTimes(1)
})

test('retains only the most recent 1,000 merged PR keys', async () => {
  const { wrapper } = wrapperWith(vi.fn().mockResolvedValue(ok))
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() =>
    result.current.mergeAll(
      'repo-a',
      Array.from({ length: 1_001 }, (_, index) => ({
        number: index + 1,
        headSha: `sha-${index + 1}`,
      })),
    ),
  )
  expect(result.current.merged).toHaveLength(1_000)
  expect(result.current.merged.has('repo-a#1')).toBe(false)
  expect(result.current.merged.has('repo-a#1001')).toBe(true)
})
test('two merges run concurrently and each failure keeps its own repo scope', async () => {
  const resolvers: ((result: MergeResult) => void)[] = []
  const mergeFetcher = vi.fn().mockImplementation(
    () =>
      new Promise<MergeResult>((resolve) => {
        resolvers.push(resolve)
      }),
  )
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  let first!: Promise<void>
  let second!: Promise<void>
  act(() => {
    first = result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  act(() => {
    second = result.current.mergeOne('repo-b', 8, 'sha-8')
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(2)
  expect(result.current.merging.has('repo-a#7')).toBe(true)
  expect(result.current.merging.has('repo-b#8')).toBe(true)
  await act(async () => {
    resolvers[0]!({ ok: false, status: 409, message: 'a is stale' })
    resolvers[1]!({ ok: false, status: 409, message: 'b is stale' })
    await Promise.all([first, second])
  })
  expect(result.current.errors.get('repo-a')).toBe('a is stale')
  expect(result.current.errors.get('repo-b')).toBe('b is stale')
  expect(result.current.merging.size).toBe(0)
})
test('a repeat click on the same PR while it is merging is a no-op', async () => {
  const mergeFetcher = vi.fn().mockImplementation(() => new Promise<MergeResult>(() => {}))
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(1)
})

test('an organisation change discards an old merge without disrupting a new one', async () => {
  const resolvers: ((result: MergeResult) => void)[] = []
  const mergeFetcher = vi.fn().mockImplementation(
    () =>
      new Promise<MergeResult>((resolve) => {
        resolvers.push(resolve)
      }),
  )
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result, rerender } = renderHook(({ org }) => usePrMerge(org), {
    initialProps: { org: 'org-a' },
    wrapper,
  })

  let oldMerge!: Promise<void>
  act(() => {
    oldMerge = result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  expect(result.current.merging.has('repo-a#7')).toBe(true)

  rerender({ org: 'org-b' })
  expect(result.current.merging.size).toBe(0)

  let newMerge!: Promise<void>
  act(() => {
    newMerge = result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(2)
  expect(result.current.merging.has('repo-a#7')).toBe(true)

  await act(async () => {
    resolvers[0]!({ ok: false, status: 409, message: 'old organisation' })
    await oldMerge
  })
  expect(result.current.merging.has('repo-a#7')).toBe(true)
  expect(result.current.errors.size).toBe(0)
  expect(invalidateSpy).not.toHaveBeenCalled()

  await act(async () => {
    resolvers[1]!(ok)
    await newMerge
  })
  expect(result.current.merging.size).toBe(0)
  expect(result.current.merged.has('repo-a#7')).toBe(true)
  expect(invalidateSpy).toHaveBeenCalledTimes(1)
})

test('mergeAll for a PR already merging via mergeOne does not issue a second request', async () => {
  const mergeFetcher = vi.fn().mockImplementation(() => new Promise<MergeResult>(() => {}))
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(1)
  act(() => {
    void result.current.mergeAll('repo-a', [{ number: 7, headSha: 'sha-7' }])
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(1)
})

test('mergeAll excludes a skipped PR from the reported total when a later PR fails', async () => {
  const mergeFetcher = vi.fn().mockImplementation(async (_repo: string, n: number) => {
    if (n === 7) return new Promise<MergeResult>(() => {}) // owned by mergeOne, never resolves
    return { ok: false, status: 409, message: 'not mergeable' } satisfies MergeResult
  })
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  await act(() =>
    result.current.mergeAll(
      'repo-a',
      [7, 9].map((n) => ({ number: n, headSha: `sha-${n}` })),
    ),
  )
  // #7 was skipped (owned by mergeOne), so the total counts only the one PR this call attempted.
  expect(result.current.errors.get('repo-a')).toBe('Merged 0 of 1; failed on #9: not mergeable')
})

test('an organisation change during refresh discards the old merge error', async () => {
  let finishRefresh!: () => void
  const { wrapper, invalidateSpy } = wrapperWith(
    vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      message: 'old organisation',
    } satisfies MergeResult),
  )
  invalidateSpy.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishRefresh = resolve
      }),
  )
  const { result, rerender } = renderHook(({ org }) => usePrMerge(org), {
    initialProps: { org: 'org-a' },
    wrapper,
  })

  let merge!: Promise<void>
  act(() => {
    merge = result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  await act(() => Promise.resolve())
  expect(invalidateSpy).toHaveBeenCalledTimes(1)

  rerender({ org: 'org-b' })
  await act(async () => {
    finishRefresh()
    await merge
  })
  expect(result.current.errors.size).toBe(0)
})

test('mergeAll abandons the rest of the queue when the organisation changes after a skipped PR', async () => {
  const resolvers = new Map<number, (result: MergeResult) => void>()
  // #10 resolves at once so a missing abandon check fails an assertion instead of hanging the queue.
  const mergeFetcher = vi.fn().mockImplementation((_repo: string, n: number) =>
    n === 10
      ? Promise.resolve(ok)
      : new Promise<MergeResult>((resolve) => {
          resolvers.set(n, resolve)
        }),
  )
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result, rerender } = renderHook(({ org }) => usePrMerge(org), {
    initialProps: { org: 'org-a' },
    wrapper,
  })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  }) // owns #7, so mergeAll skips it
  let queue!: Promise<void>
  act(() => {
    queue = result.current.mergeAll(
      'repo-a',
      [7, 9, 10].map((n) => ({ number: n, headSha: `sha-${n}` })),
    )
  })
  expect(mergeFetcher.mock.calls.map((call) => call[1] as number)).toEqual([7, 9]) // 7 from mergeOne, 9 from the queue

  rerender({ org: 'org-b' })
  await act(async () => {
    resolvers.get(9)!(ok)
    await queue
  })
  expect(mergeFetcher.mock.calls.map((call) => call[1] as number)).toEqual([7, 9]) // #10 never requested
  expect(result.current.merged.size).toBe(0)
  expect(invalidateSpy).not.toHaveBeenCalled()
})

test('mergeAll over only skipped PRs still refreshes the snapshot and reports no error', async () => {
  const mergeFetcher = vi.fn().mockImplementation(() => new Promise<MergeResult>(() => {}))
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  await act(() => result.current.mergeAll('repo-a', [{ number: 7, headSha: 'sha-7' }]))
  expect(mergeFetcher).toHaveBeenCalledTimes(1)
  expect(invalidateSpy).toHaveBeenCalledTimes(1)
  expect(result.current.errors.size).toBe(0)
  expect(result.current.merging.has('repo-a#all')).toBe(false)
})

test('a snapshot that is briefly absent does not reset an in-flight merge', async () => {
  const resolvers: ((result: MergeResult) => void)[] = []
  const mergeFetcher = vi.fn().mockImplementation(
    () =>
      new Promise<MergeResult>((resolve) => {
        resolvers.push(resolve)
      }),
  )
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result, rerender } = renderHook<ReturnType<typeof usePrMerge>, { org?: string }>(
    ({ org }) => usePrMerge(org),
    { initialProps: { org: 'org-a' }, wrapper },
  )
  let merge!: Promise<void>
  act(() => {
    merge = result.current.mergeOne('repo-a', 7, 'sha-7')
  })

  rerender({ org: undefined })
  rerender({ org: 'org-a' })
  expect(result.current.merging.has('repo-a#7')).toBe(true)
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(1)

  await act(async () => {
    resolvers[0]!(ok)
    await merge
  })
  expect(result.current.merged.has('repo-a#7')).toBe(true)
  expect(invalidateSpy).toHaveBeenCalledTimes(1)
})

test('returning to an organisation whose merge is still pending does not admit a second request', async () => {
  const mergeFetcher = vi.fn().mockImplementation(() => new Promise<MergeResult>(() => {}))
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result, rerender } = renderHook(({ org }) => usePrMerge(org), {
    initialProps: { org: 'org-a' },
    wrapper,
  })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  rerender({ org: 'org-b' })
  rerender({ org: 'org-a' })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(1)
})

test('mergeAll excludes a PR that another merge takes while the queue is waiting', async () => {
  let failFirst!: (result: MergeResult) => void
  const mergeFetcher = vi.fn().mockImplementation((_repo: string, n: number) =>
    n === 9
      ? new Promise<MergeResult>((resolve) => {
          failFirst = resolve
        })
      : new Promise<MergeResult>(() => {}),
  )
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  let queue!: Promise<void>
  act(() => {
    queue = result.current.mergeAll(
      'repo-a',
      [9, 7].map((n) => ({ number: n, headSha: `sha-${n}` })),
    )
  })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7') // takes #7 while #9 is in flight
  })
  await act(async () => {
    failFirst({ ok: false, status: 409, message: 'not mergeable' })
    await queue
  })
  expect(result.current.errors.get('repo-a')).toBe('Merged 0 of 1; failed on #9: not mergeable')
})

test('mergeAll excludes a PR owned elsewhere even when it sits after the failing one', async () => {
  const mergeFetcher = vi.fn().mockImplementation(async (_repo: string, n: number) => {
    if (n === 7) return new Promise<MergeResult>(() => {})
    return { ok: false, status: 409, message: 'not mergeable' } satisfies MergeResult
  })
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  act(() => {
    void result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  await act(() =>
    result.current.mergeAll(
      'repo-a',
      [9, 7].map((n) => ({ number: n, headSha: `sha-${n}` })),
    ),
  )
  expect(result.current.errors.get('repo-a')).toBe('Merged 0 of 1; failed on #9: not mergeable')
})

test('a mergeOne success that lands after an organisation change is discarded', async () => {
  let resolve!: (result: MergeResult) => void
  const mergeFetcher = vi.fn().mockImplementation(
    () =>
      new Promise<MergeResult>((r) => {
        resolve = r
      }),
  )
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result, rerender } = renderHook(({ org }) => usePrMerge(org), {
    initialProps: { org: 'org-a' },
    wrapper,
  })
  let merge!: Promise<void>
  act(() => {
    merge = result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  rerender({ org: 'org-b' })
  await act(async () => {
    resolve(ok)
    await merge
  })
  expect(result.current.merged.size).toBe(0)
  expect(result.current.receipts.size).toBe(0)
  expect(invalidateSpy).not.toHaveBeenCalled()
})

test('a mergeOne rejection that lands after an organisation change surfaces no error', async () => {
  let reject!: (error: Error) => void
  const mergeFetcher = vi.fn().mockImplementation(
    () =>
      new Promise<MergeResult>((_resolve, r) => {
        reject = r
      }),
  )
  const { wrapper } = wrapperWith(mergeFetcher)
  const { result, rerender } = renderHook(({ org }) => usePrMerge(org), {
    initialProps: { org: 'org-a' },
    wrapper,
  })
  let merge!: Promise<void>
  act(() => {
    merge = result.current.mergeOne('repo-a', 7, 'sha-7')
  })
  rerender({ org: 'org-b' })
  await act(async () => {
    reject(new Error('old organisation exploded'))
    await merge
  })
  expect(result.current.errors.size).toBe(0)
})

test('a second mergeAll on a repo whose queue is already running does nothing', async () => {
  let resolve!: (result: MergeResult) => void
  const mergeFetcher = vi.fn().mockImplementation(
    () =>
      new Promise<MergeResult>((r) => {
        resolve = r
      }),
  )
  const { wrapper, invalidateSpy } = wrapperWith(mergeFetcher)
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  const prs = [{ number: 7, headSha: 'sha-7' }]
  let first!: Promise<void>
  act(() => {
    first = result.current.mergeAll('repo-a', prs)
  })
  await act(() => result.current.mergeAll('repo-a', prs))
  expect(mergeFetcher).toHaveBeenCalledTimes(1)
  expect(invalidateSpy).not.toHaveBeenCalled()
  await act(async () => {
    resolve(ok)
    await first
  })
  expect(mergeFetcher).toHaveBeenCalledTimes(1)
  expect(invalidateSpy).toHaveBeenCalledTimes(1)
})

test('a merge invalidates the same query prefix the snapshot hook reads under', async () => {
  const client = new QueryClient()
  const calls: unknown[] = []
  client.setQueryData(['dashboard-snapshot', 'https://x.example/api/dashboard/snapshot'], {
    org: 'o',
  })
  const original = client.invalidateQueries.bind(client)
  client.invalidateQueries = ((filters: { queryKey: unknown[] }) => {
    calls.push(filters.queryKey)
    return original(filters)
  }) as typeof client.invalidateQueries
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <CiConfigProvider value={{ apiBase: '', mergeFetcher: () => Promise.resolve(ok) }}>
        {children}
      </CiConfigProvider>
    </QueryClientProvider>
  )
  const { result } = renderHook(() => usePrMerge(), { wrapper })
  await act(() => result.current.mergeOne('repo-a', 7, 'sha-7'))
  expect(calls).toEqual([['dashboard-snapshot']])
  expect(
    client.getQueryState(['dashboard-snapshot', 'https://x.example/api/dashboard/snapshot'])
      ?.isInvalidated,
  ).toBe(true)
})
test('without a mergeFetcher mergeOne POSTs the repo, pull number and head sha to apiBase + /api/dashboard/merge', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ merged: true, sha: 's' }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  try {
    const queryClient = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <CiConfigProvider value={{ apiBase: 'https://x.example/' }}>{children}</CiConfigProvider>
      </QueryClientProvider>
    )
    const { result } = renderHook(() => usePrMerge(), { wrapper })
    await act(() => result.current.mergeOne('repo-a', 7, 'sha-7'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://x.example/api/dashboard/merge')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      repo: 'repo-a',
      pullNumber: 7,
      headSha: 'sha-7',
    })
    expect(result.current.errors.size).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})
