import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchAuthConfig } from './authConfig'

const config = { tenantId: 't', clientId: 'c', scope: 'api://c/access_as_user' }

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch(impl: () => Promise<Response>) {
  const fn = vi.fn(impl)
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('fetchAuthConfig', () => {
  it('returns the config from a 200 and requests it with a timeout signal', async () => {
    const fn = stubFetch(() => Promise.resolve(Response.json(config)))
    await expect(fetchAuthConfig('https://api.example')).resolves.toEqual(config)
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.example/api/dashboard/auth')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([
    ['204', () => Promise.resolve(new Response(null, { status: 204 }))],
    ['404', () => Promise.resolve(new Response('no', { status: 404 }))],
    ['500', () => Promise.resolve(new Response('no', { status: 500 }))],
    ['a rejected fetch', () => Promise.reject(new TypeError('offline'))],
    ['an HTML 200', () => Promise.resolve(new Response('<html></html>', { status: 200 }))],
    ['JSON missing clientId', () => Promise.resolve(Response.json({ tenantId: 't', scope: 's' }))],
  ])('returns null for %s', async (_name, impl) => {
    stubFetch(impl)
    await expect(fetchAuthConfig('')).resolves.toBeNull()
  })
})
