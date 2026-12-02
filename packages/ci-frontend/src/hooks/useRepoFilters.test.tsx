// src/hooks/useRepoFilters.test.tsx
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderHook, act } from '@testing-library/react'
import { CiConfigProvider } from '../CiConfigContext'
import { useRepoFilters } from './useRepoFilters'

const KEY = 'ci-dashboard:repo-filters'

// Wrap the hook in a CiConfigProvider carrying a storageNamespace so the
// namespaced key path is exercised.
function nsWrapper(namespace: string) {
  return ({ children }: { children: ReactNode }) => (
    <CiConfigProvider value={{ apiBase: '', storageNamespace: namespace }}>
      {children}
    </CiConfigProvider>
  )
}

describe('useRepoFilters', () => {
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => vi.restoreAllMocks())

  it('defaults to empty, inactive filters', () => {
    const { result } = renderHook(() => useRepoFilters())
    expect(result.current.filters.search).toBe('')
    expect(result.current.filters.visibility.size).toBe(0)
    expect(result.current.isActive).toBe(false)
  })

  it('setSearch updates state, marks active, and persists', () => {
    const { result } = renderHook(() => useRepoFilters())
    act(() => {
      result.current.setSearch('engine')
    })
    expect(result.current.filters.search).toBe('engine')
    expect(result.current.isActive).toBe(true)
    expect((JSON.parse(localStorage.getItem(KEY)!) as { search: string }).search).toBe('engine')
  })

  it('toggleVisibility adds then removes a member', () => {
    const { result } = renderHook(() => useRepoFilters())
    act(() => {
      result.current.toggleVisibility('private')
    })
    expect(result.current.filters.visibility.has('private')).toBe(true)
    act(() => {
      result.current.toggleVisibility('private')
    })
    expect(result.current.filters.visibility.has('private')).toBe(false)
  })

  it('toggleCiStatus and toggleHasOpenPrs work and set isActive', () => {
    const { result } = renderHook(() => useRepoFilters())
    act(() => {
      result.current.toggleCiStatus('failing')
    })
    act(() => {
      result.current.toggleHasOpenPrs()
    })
    expect(result.current.filters.ciStatus.has('failing')).toBe(true)
    expect(result.current.filters.hasOpenPrs).toBe(true)
    expect(result.current.isActive).toBe(true)
  })

  it('clear resets every filter to default', () => {
    const { result } = renderHook(() => useRepoFilters())
    act(() => {
      result.current.setSearch('x')
    })
    act(() => {
      result.current.toggleCiStatus('passing')
    })
    act(() => {
      result.current.clear()
    })
    expect(result.current.isActive).toBe(false)
    expect(result.current.filters.ciStatus.size).toBe(0)
  })

  it('seeds from existing localStorage (Sets rehydrated from arrays)', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        search: 'seed',
        visibility: ['public'],
        ciStatus: ['failing'],
        hasOpenPrs: true,
      }),
    )
    const { result } = renderHook(() => useRepoFilters())
    expect(result.current.filters.search).toBe('seed')
    expect(result.current.filters.visibility.has('public')).toBe(true)
    expect(result.current.filters.ciStatus.has('failing')).toBe(true)
    expect(result.current.filters.hasOpenPrs).toBe(true)
  })

  it('falls back to defaults on malformed JSON', () => {
    localStorage.setItem(KEY, '{not json')
    const { result } = renderHook(() => useRepoFilters())
    expect(result.current.isActive).toBe(false)
  })

  it('uses defaults when localStorage reads throw, without overwriting the stored filters', () => {
    const stored = JSON.stringify({
      search: 'kept',
      visibility: [],
      ciStatus: [],
      hasOpenPrs: false,
    })
    localStorage.setItem(KEY, stored)
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied')
    })
    const { result } = renderHook(() => useRepoFilters())
    expect(result.current.isActive).toBe(false)
    expect(result.current.filters.search).toBe('')
    getItem.mockRestore()
    expect(localStorage.getItem(KEY)).toBe(stored)
  })

  it('keeps in-memory filter state when localStorage writes throw', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage full')
    })
    const { result } = renderHook(() => useRepoFilters())
    act(() => {
      result.current.setSearch('engine')
    })
    expect(result.current.filters.search).toBe('engine')
    expect(result.current.isActive).toBe(true)
  })

  it('persists to and seeds from the namespaced key when storageNamespace is set', () => {
    const NS_KEY = `${KEY}:acme`
    localStorage.setItem(
      NS_KEY,
      JSON.stringify({
        search: 'ns-seed',
        visibility: ['private'],
        ciStatus: [],
        hasOpenPrs: false,
      }),
    )
    const { result } = renderHook(() => useRepoFilters(), { wrapper: nsWrapper('acme') })
    // Seeds from the namespaced key, not the bare default key.
    expect(result.current.filters.search).toBe('ns-seed')
    expect(result.current.filters.visibility.has('private')).toBe(true)
    // Writes back under the namespaced key.
    act(() => {
      result.current.setSearch('changed')
    })
    expect((JSON.parse(localStorage.getItem(NS_KEY)!) as { search: string }).search).toBe('changed')
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('drops unknown members from persisted Sets (untrusted localStorage)', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        search: '',
        visibility: ['public', 'bogus'],
        ciStatus: ['running', 'failing', 'garbage', 42],
        hasOpenPrs: false,
      }),
    )
    const { result } = renderHook(() => useRepoFilters())
    expect([...result.current.filters.visibility]).toEqual(['public'])
    expect([...result.current.filters.ciStatus]).toEqual(['running', 'failing'])
  })

  it('resumes persisting after a failed initial read once the user changes something', () => {
    localStorage.setItem(KEY, JSON.stringify({ search: 'kept' }))
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied')
    })
    const { result } = renderHook(() => useRepoFilters())
    getItem.mockRestore()
    act(() => {
      result.current.setSearch('fresh')
    })
    expect((JSON.parse(localStorage.getItem(KEY)!) as { search: string }).search).toBe('fresh')
  })

  it('isolates the filters of two namespaced boards', () => {
    const a = renderHook(() => useRepoFilters(), { wrapper: nsWrapper('a') })
    const b = renderHook(() => useRepoFilters(), { wrapper: nsWrapper('b') })
    act(() => {
      a.result.current.setSearch('only-a')
    })
    expect(b.result.current.filters.search).toBe('')
    expect(localStorage.getItem(`${KEY}:b`)).toBeNull()
    expect((JSON.parse(localStorage.getItem(`${KEY}:a`)!) as { search: string }).search).toBe(
      'only-a',
    )
  })

  it('ignores persisted values of the wrong type', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ search: 5, hasOpenPrs: 'yes', readyToMerge: 1, visibility: 'private' }),
    )
    const { result } = renderHook(() => useRepoFilters())
    expect(result.current.filters.search).toBe('')
    expect(result.current.filters.hasOpenPrs).toBe(false)
    expect(result.current.filters.readyToMerge).toBe(false)
    expect(result.current.filters.visibility.size).toBe(0)
    expect(result.current.isActive).toBe(false)
  })

  it.each(['null', '5', '"text"', '[]'])('falls back to defaults for non-object JSON %s', (raw) => {
    localStorage.setItem(KEY, raw)
    const { result } = renderHook(() => useRepoFilters())
    expect(result.current.isActive).toBe(false)
    expect(result.current.filters.search).toBe('')
  })
})
