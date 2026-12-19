import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mountWithDeadline } from './mount'
import type { AdminSession } from './auth/entraSession'

const session = { username: 'a@b.c' } as AdminSession

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function deferred() {
  let resolve!: (value: AdminSession | null) => void
  const promise = new Promise<AdminSession | null>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

it('renders once, with the session, when start settles in time', async () => {
  const render = vi.fn()
  const { promise, resolve } = deferred()
  mountWithDeadline(() => promise, render, 3000)
  await vi.advanceTimersByTimeAsync(2999)
  resolve(session)
  await vi.advanceTimersByTimeAsync(10)
  expect(render.mock.calls).toEqual([[session]])
})

it('renders the public board at the deadline, then again when the session arrives', async () => {
  const render = vi.fn()
  const { promise, resolve } = deferred()
  mountWithDeadline(() => promise, render, 3000)
  await vi.advanceTimersByTimeAsync(3000)
  expect(render.mock.calls).toEqual([[null]])
  resolve(session)
  await vi.advanceTimersByTimeAsync(0)
  expect(render.mock.calls).toEqual([[null], [session]])
})

it('does not render a second public board when start settles late with no session', async () => {
  const render = vi.fn()
  const { promise, resolve } = deferred()
  mountWithDeadline(() => promise, render, 3000)
  await vi.advanceTimersByTimeAsync(3000)
  resolve(null)
  await vi.advanceTimersByTimeAsync(0)
  expect(render).toHaveBeenCalledTimes(1)
})

it('falls back to the public board when start rejects', async () => {
  const render = vi.fn()
  mountWithDeadline(() => Promise.reject(new Error('boom')), render, 3000)
  await vi.advanceTimersByTimeAsync(0)
  expect(render.mock.calls).toEqual([[null]])
})
