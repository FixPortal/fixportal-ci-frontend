import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import type { AdminSession } from './auth/entraSession'

// Real CiBoard: the point is that the library keeps public and admin snapshots apart.
beforeEach(() => {
  // jsdom lacks both; the board's theme and header measuring use them.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function snapshot(repoName: string, isPrivate: boolean) {
  return {
    refreshedAt: '2026-07-16T10:00:00Z',
    org: 'FixPortal',
    repositories: [
      {
        name: repoName,
        htmlUrl: `https://github.com/FixPortal/${repoName}`,
        private: isPrivate,
        workflows: [],
        pullRequests: [],
        metrics: null,
        deploys: [],
        packages: [],
      },
    ],
    summary: [],
    lastMergedPr: null,
    ciTrend: [],
  }
}

it('switches from the public to the admin snapshot, and a late public reply cannot replace it', async () => {
  let releasePublic!: () => void
  const publicGate = new Promise<void>((resolve) => {
    releasePublic = resolve
  })
  const publicReply = Response.json(snapshot('public-repo', false))
  const readPublicReply = vi.spyOn(publicReply, 'json')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/api/dashboard/snapshot/admin')) {
        return Response.json(snapshot('secret-repo', true))
      }
      await publicGate
      return publicReply
    }),
  )
  const admin: AdminSession = {
    username: 'a@b.c',
    isAdmin: true,
    signIn: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
    getToken: () => Promise.resolve('tok'),
  }

  const view = render(<App session={null} />)
  view.rerender(<App session={admin} />)
  await screen.findByText('secret-repo')

  releasePublic()
  await vi.waitFor(() => {
    expect(readPublicReply).toHaveBeenCalled()
  })
  // Let the board finish with the reply it has just read before looking at the page.
  await act(async () => {
    await readPublicReply.mock.results[0]?.value
  })
  expect(screen.getByText('secret-repo')).toBeTruthy()
  expect(screen.queryByText('public-repo')).toBeNull()
})
