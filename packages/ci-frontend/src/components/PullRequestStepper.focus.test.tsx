import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { PullRequestStepper } from './PullRequestStepper'
import type { OpenPr } from '../lib/flattenOpenPrs'

function pr(n: number): OpenPr {
  return {
    repo: 'x/y',
    number: n,
    title: `PR ${n}`,
    author: 'octocat',
    htmlUrl: `https://github.com/x/y/pull/${n}`,
    isDraft: false,
    createdAt: '2026-05-30T00:00:00Z',
  }
}

test('focus returns to the dialog when the focused nav button disables itself', () => {
  render(<PullRequestStepper prs={[pr(1), pr(2)]} onClose={() => {}} />)
  const next = screen.getByRole('button', { name: /next/i })
  next.focus()
  fireEvent.click(next)
  expect(next).toBeDisabled()
  expect(screen.getByRole('dialog')).toHaveFocus()
})

test('focus stays on a nav button that is still enabled', () => {
  render(<PullRequestStepper prs={[pr(1), pr(2), pr(3)]} onClose={() => {}} />)
  const next = screen.getByRole('button', { name: /next/i })
  next.focus()
  fireEvent.click(next)
  expect(next).toHaveFocus()
})
