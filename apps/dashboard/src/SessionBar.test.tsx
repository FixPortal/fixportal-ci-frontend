import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionBar } from './SessionBar'
import type { AdminSession } from './auth/entraSession'

afterEach(cleanup)

const base: AdminSession = {
  username: null,
  isAdmin: false,
  signIn: vi.fn(() => Promise.resolve()),
  signOut: vi.fn(() => Promise.resolve()),
  getToken: vi.fn(() => Promise.resolve('')),
}

it('shows only Sign in when signed out', () => {
  render(<SessionBar session={base} />)
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
})

it('shows the username and no warning for an admin', () => {
  render(<SessionBar session={{ ...base, username: 'a@b.c', isAdmin: true }} />)
  expect(screen.getByText('a@b.c')).toBeTruthy()
  expect(screen.queryByText(/can't administer/)).toBeNull()
})

it('says so, announced, when sign-in cannot start, and lets the user retry', async () => {
  const signIn = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValue(undefined)
  render(<SessionBar session={{ ...base, signIn }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe('Sign-in could not start. Reload the page and try again.')
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  await vi.waitFor(() => {
    expect(screen.queryByRole('alert')).toBeNull()
  })
  expect(signIn).toHaveBeenCalledTimes(2)
})
