import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DashboardSnapshot, MergedPr, RepositorySnapshot } from './api/types'
import { CiBoard } from './CiBoard'

function repo(name: string, over: Partial<RepositorySnapshot> = {}): RepositorySnapshot {
  return {
    name,
    htmlUrl: '',
    private: false,
    workflows: [],
    pullRequests: [],
    metrics: null,
    deploys: [],
    packages: [],
    ...over,
  }
}

const merged = (title: string, mergedAt: string): MergedPr => ({
  title,
  mergedAt,
  number: 1,
  author: 'alice',
  repo: 'r',
  htmlUrl: 'https://github.com/FixPortal/r/pull/1',
})

const base: DashboardSnapshot = {
  refreshedAt: '2026-06-22T10:00:00Z',
  org: 'FixPortal',
  repositories: [],
  summary: [],
  lastMergedPr: null,
}

function renderGuest(value: DashboardSnapshot, storageNamespace: string) {
  return render(
    <CiBoard
      adminSignal={false}
      snapshotFetcher={async () => value}
      storageNamespace={storageNamespace}
    />,
  )
}

beforeEach(() => {
  localStorage.clear()
})

describe('empty-state copy when Hide No-CI is on', () => {
  it('names Hide No-CI rather than offering Clear filters when a filter is also active', async () => {
    renderGuest({ ...base, repositories: [repo('static-site')] }, 'copy-precedence')
    await userEvent.click(await screen.findByRole('button', { name: 'Hide No-CI' }))
    await userEvent.type(screen.getByRole('searchbox'), 'static')

    expect(await screen.findByText('All repositories are No-CI — hidden.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
    expect(screen.queryByText(/No repositories match/)).not.toBeInTheDocument()
  })

  it('labels the toggle with how many repositories are hidden', async () => {
    renderGuest(
      {
        ...base,
        repositories: [
          repo('static-a'),
          repo('static-b'),
          repo('with-ci', {
            workflows: [{ name: 'ci', file: 'ci.yml', state: 'success', lastRun: null }],
          }),
        ],
      },
      'copy-label',
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Hide No-CI' }))
    expect(await screen.findByRole('button', { name: 'Show No-CI · 2 hidden' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

describe('last merged PR selection', () => {
  it('picks the latest repository merge by instant, not by string order across offsets', async () => {
    // 10:00+05:00 is 05:00Z, earlier than 08:00Z although it sorts later as a string.
    renderGuest(
      {
        ...base,
        repositories: [
          repo('a', { lastMergedPr: merged('Earlier instant', '2026-06-22T10:00:00+05:00') }),
          repo('b', { lastMergedPr: merged('Later instant', '2026-06-22T08:00:00Z') }),
        ],
      },
      'merged-offset',
    )
    expect(await screen.findByText('Later instant')).toBeInTheDocument()
    expect(screen.queryByText('Earlier instant')).not.toBeInTheDocument()
  })

  it('skips an unparseable mergedAt instead of letting it win or block later entries', async () => {
    renderGuest(
      {
        ...base,
        repositories: [
          repo('a', { lastMergedPr: merged('Unparseable', 'not-a-date') }),
          repo('b', { lastMergedPr: merged('Parseable', '2026-06-22T08:00:00Z') }),
        ],
      },
      'merged-nan',
    )
    expect(await screen.findByText('Parseable')).toBeInTheDocument()
    expect(screen.queryByText('Unparseable')).not.toBeInTheDocument()
  })
})
