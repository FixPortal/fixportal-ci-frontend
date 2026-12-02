import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { PullRequestStepper } from './PullRequestStepper'
import type { OpenPr } from '../lib/flattenOpenPrs'

function pr(n: number, over: Partial<OpenPr> = {}): OpenPr {
  return {
    repo: 'x/y',
    number: n,
    title: `PR ${n}`,
    author: 'octocat',
    htmlUrl: `https://github.com/x/y/pull/${n}`,
    isDraft: false,
    createdAt: '2026-05-30T00:00:00Z',
    ...over,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

test('the native cancel event (Escape) closes the dialog through onClose', () => {
  const onClose = vi.fn()
  render(<PullRequestStepper prs={[pr(1)]} onClose={onClose} />)
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('a click on the backdrop outside the dialog box closes it, a click inside does not', () => {
  const onClose = vi.fn()
  render(<PullRequestStepper prs={[pr(1)]} onClose={onClose} />)
  const dialog = screen.getByRole('dialog')
  // jsdom lays everything out as a 0x0 box at the origin: (0, 0) is inside it.
  fireEvent.click(dialog, { clientX: 0, clientY: 0 })
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.click(dialog, { clientX: 50, clientY: 50 })
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('arrow keys page forwards and backwards and stop at both ends', () => {
  render(<PullRequestStepper prs={[pr(1), pr(2)]} onClose={() => {}} />)
  const dialog = screen.getByRole('dialog')
  fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
  expect(screen.getByText('1 / 2')).toBeInTheDocument()
  fireEvent.keyDown(dialog, { key: 'ArrowRight' })
  expect(screen.getByText('2 / 2')).toBeInTheDocument()
  fireEvent.keyDown(dialog, { key: 'ArrowRight' })
  expect(screen.getByText('2 / 2')).toBeInTheDocument()
  fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
  expect(screen.getByText('1 / 2')).toBeInTheDocument()
})

test.each([
  ['2026-05-30T00:00:00Z', 'quiet'],
  ['2026-05-20T00:00:00Z', 'amber'],
  ['2026-05-01T00:00:00Z', 'red'],
])('tones a PR created %s as %s and flags a draft', (createdAt, tone) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
  const { container } = render(
    <PullRequestStepper prs={[pr(1, { createdAt, isDraft: true })]} onClose={() => {}} />,
  )
  const card = container.querySelector('.pr-card')
  expect(card).toHaveClass(`pr-card--${tone}`)
  expect(card).toHaveClass('pr-card--draft')
  expect(screen.getByText(/· draft$/)).toBeInTheDocument()
})
