import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CiBoard } from './CiBoard'
import type { DashboardSnapshot } from './api/types'

const snapshot: DashboardSnapshot = {
  refreshedAt: '2026-06-22T10:00:00Z',
  org: 'FixPortal',
  repositories: [
    {
      name: 'recovered-repo',
      htmlUrl: '',
      private: false,
      workflows: [],
      pullRequests: [],
      metrics: null,
      deploys: [],
      packages: [],
    },
  ],
  summary: [],
  lastMergedPr: null,
}

// Advances the faked clock inside act so React Query's batched notifications reach the DOM.
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('retries a failed fetch once, shows the unavailable banner, then recovers on the next 30s poll', async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('network down'))
    .mockRejectedValueOnce(new TypeError('network down'))
    .mockResolvedValue(
      new Response(JSON.stringify(snapshot), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
  vi.stubGlobal('fetch', fetchMock)
  render(<CiBoard adminSignal={false} apiBase="https://flaky.example" storageNamespace="flaky" />)

  // The first attempt fails at once; the single default retry (CiBoard.tsx retry: 1)
  // waits one second, and only its failure surfaces the banner.
  await tick(0)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(/Dashboard unavailable/)).not.toBeInTheDocument()
  await tick(1_050)
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(screen.getByText(/Dashboard unavailable/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Retry now' })).toBeInTheDocument()

  // The 30s poll is the recovery path: no user action is needed.
  await tick(30_000)
  expect(fetchMock).toHaveBeenCalledTimes(3)
  expect(screen.getByText('recovered-repo')).toBeInTheDocument()
  expect(screen.queryByText(/Dashboard unavailable/)).not.toBeInTheDocument()
})
