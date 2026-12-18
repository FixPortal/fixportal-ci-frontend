import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAdminApi } from './adminApi'

const api = createAdminApi('https://api.example', () => Promise.resolve('tok'))

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch(impl: () => Promise<Response>) {
  const fn = vi.fn(impl)
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('adminSnapshotFetcher', () => {
  it('sends the bearer token and returns the snapshot', async () => {
    const fn = stubFetch(() => Promise.resolve(Response.json({ repos: [] })))
    await expect(api.adminSnapshotFetcher()).resolves.toEqual({ repos: [] })
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.example/api/dashboard/snapshot/admin')
    expect(init.headers).toEqual({ Authorization: 'Bearer tok' })
  })

  it('returns null for 204', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    await expect(api.adminSnapshotFetcher()).resolves.toBeNull()
  })

  it('throws with the status for another failure', async () => {
    stubFetch(() => Promise.resolve(new Response('x', { status: 502 })))
    await expect(api.adminSnapshotFetcher()).rejects.toThrow('502')
  })
})

describe('mergeFetcher', () => {
  it('posts the body with the bearer token and maps success', async () => {
    const fn = stubFetch(() => Promise.resolve(Response.json({ merged: true, sha: 'abc' })))
    await expect(api.mergeFetcher('o/r', 7, 'head')).resolves.toEqual({ ok: true, sha: 'abc' })
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.example/api/dashboard/merge')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok' })
    expect(JSON.parse(init.body as string)).toEqual({ repo: 'o/r', pullNumber: 7, headSha: 'head' })
  })

  it.each([
    ['merged:false', () => Response.json({ merged: false, sha: 'abc' })],
    ['an HTML body', () => new Response('<html></html>', { status: 200 })],
  ])('does not report %s as a merge', async (_name, make) => {
    stubFetch(() => Promise.resolve(make()))
    await expect(api.mergeFetcher('o/r', 1, 'h')).resolves.toEqual({
      ok: false,
      status: 200,
      message: 'Invalid merge response',
    })
  })

  it('returns the token failure message with a null status and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fn = stubFetch(() => Promise.resolve(Response.json({ merged: true })))
    const failing = createAdminApi('', () => Promise.reject(new Error('Your sign-in has expired.')))
    await expect(failing.mergeFetcher('o/r', 1, 'h')).resolves.toEqual({
      ok: false,
      status: null,
      message: 'Your sign-in has expired.',
    })
    expect(fn).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it.each([401, 403])('maps %i to a not-authorised message', async (status) => {
    stubFetch(() => Promise.resolve(new Response('{}', { status })))
    await expect(api.mergeFetcher('o/r', 1, 'h')).resolves.toEqual({
      ok: false,
      message: 'Not authorised to merge',
      status,
    })
  })

  it('returns the error text of a 409', async () => {
    stubFetch(() => Promise.resolve(Response.json({ error: 'head moved' }, { status: 409 })))
    await expect(api.mergeFetcher('o/r', 1, 'h')).resolves.toEqual({
      ok: false,
      status: 409,
      message: 'head moved',
    })
  })

  it('never throws on a network failure, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubFetch(() => Promise.reject(new TypeError('offline')))
    await expect(api.mergeFetcher('o/r', 1, 'h')).resolves.toEqual({
      ok: false,
      status: null,
      message: 'Network error',
    })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})
