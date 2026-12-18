import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionBar } from './SessionBar'
import type { AdminSession } from './auth/entraSession'

afterEach(cleanup)

const base: AdminSession = {
  username: null,
  isAdmin: false,
  signIn: vi.fn(),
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
