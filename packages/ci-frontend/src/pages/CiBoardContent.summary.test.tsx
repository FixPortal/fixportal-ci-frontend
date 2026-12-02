import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DashboardSnapshot, RepositorySnapshot } from '../api/types'
import { CiBoard } from '../CiBoard'

function repo(name: string, over: Partial<RepositorySnapshot> = {}): RepositorySnapshot {
  return {
    name,
    htmlUrl: '',
    private: false,
    workflows: [{ name: 'ci', file: 'ci.yml', state: 'success', lastRun: null }],
    pullRequests: [],
    metrics: null,
    deploys: [],
    packages: [],
    ...over,
  }
}

// The server summary deliberately disagrees with the repository list (99 vs the real
// count), so which source the strip used is readable straight off the repos tile.
const snapshot: DashboardSnapshot = {
  refreshedAt: '2026-06-22T10:00:00Z',
  org: 'FixPortal',
  repositories: [
    repo('broken', {
      workflows: [{ name: 'ci', file: 'ci.yml', state: 'failure', lastRun: null }],
    }),
    repo('fine'),
    repo('static-site', { workflows: [] }),
    repo('secret', { private: true }),
  ],
  summary: [{ key: 'repos', count: 99 }],
  lastMergedPr: null,
}

const reposTile = () => document.querySelector('[data-key="repos"]')

describe('CiBoardContent summary source', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('uses the server summary for an unfiltered admin board', async () => {
    render(
      <CiBoard
        adminSignal={true}
        adminSnapshotFetcher={async () => snapshot}
        storageNamespace="summary-admin"
      />,
    )
    expect(await screen.findByText('broken')).toBeInTheDocument()
    expect(reposTile()).toHaveTextContent('99Repositories')
  })

  it('recomputes the summary from the visible repositories once a filter chip is active', async () => {
    render(
      <CiBoard
        adminSignal={true}
        adminSnapshotFetcher={async () => snapshot}
        storageNamespace="summary-chip"
      />,
    )
    expect(await screen.findByText('broken')).toBeInTheDocument()
    await userEvent.click(
      within(screen.getByRole('search')).getByRole('button', { name: /failing/i }),
    )
    expect(await screen.findByText(/1 of 4 repositories/)).toBeInTheDocument()
    expect(reposTile()).toHaveTextContent('1Repositories')
  })

  it('recomputes the summary from the visible repositories once Hide No-CI is active', async () => {
    render(
      <CiBoard
        adminSignal={true}
        adminSnapshotFetcher={async () => snapshot}
        storageNamespace="summary-noci"
      />,
    )
    expect(await screen.findByText('static-site')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /hide no-ci/i }))
    expect(await screen.findByText(/3 of 4 repositories/)).toBeInTheDocument()
    expect(reposTile()).toHaveTextContent('3Repositories')
  })

  it('recomputes the summary for a non-admin even though the server sent one', async () => {
    render(
      <CiBoard
        adminSignal={false}
        snapshotFetcher={async () => snapshot}
        storageNamespace="summary-guest"
      />,
    )
    expect(await screen.findByText('broken')).toBeInTheDocument()
    expect(screen.queryByText('secret')).not.toBeInTheDocument()
    expect(reposTile()).toHaveTextContent('3Repositories')
  })
})

describe('CiBoardContent persisted visibility filter across a role change', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('stops applying a persisted private-only filter when the viewer flips from admin to guest', async () => {
    localStorage.setItem(
      'ci-dashboard:repo-filters:visibility-flip',
      JSON.stringify({ visibility: ['private'] }),
    )
    const props = {
      snapshotFetcher: async () => snapshot,
      adminSnapshotFetcher: async () => snapshot,
      storageNamespace: 'visibility-flip',
    }
    const { rerender } = render(<CiBoard adminSignal={true} {...props} />)
    expect(await screen.findByText('secret')).toBeInTheDocument()
    expect(screen.queryByText('fine')).not.toBeInTheDocument()

    rerender(<CiBoard adminSignal={false} {...props} />)
    expect(await screen.findByText('fine')).toBeInTheDocument()
    expect(screen.queryByText('secret')).not.toBeInTheDocument()
    expect(screen.queryByText(/No repositories match/)).not.toBeInTheDocument()
  })
})
