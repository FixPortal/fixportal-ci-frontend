import { afterEach, expect, test, vi } from 'vitest'
import { mergePullRequest } from './mergePullRequest'

afterEach(() => {
  vi.unstubAllGlobals()
})

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('POSTs repo, pullNumber and headSha to the merge URL and returns the merge sha', async () => {
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { merged: true, sha: 'abc123' }))
  vi.stubGlobal('fetch', fetchMock)
  const result = await mergePullRequest(
    '/api/dashboard/merge',
    'fixportal-ci-frontend',
    42,
    'deadbeef',
  )
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/dashboard/merge',
    expect.objectContaining({ method: 'POST' }),
  )
  const init = fetchMock.mock.calls[0]![1] as { body: string }
  const body: unknown = JSON.parse(init.body)
  expect(body).toEqual({ repo: 'fixportal-ci-frontend', pullNumber: 42, headSha: 'deadbeef' })
  expect(result).toEqual({ ok: true, sha: 'abc123' })
})

test('maps a 409 (no longer mergeable) to a failure result with the backend message', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(jsonResponse(409, { error: 'Pull request is not mergeable' })),
  )
  const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  expect(result).toEqual({ ok: false, status: 409, message: 'Pull request is not mergeable' })
})

test('maps a 401/403 to a failure result with a generic admin-auth message', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(403, {})))
  const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  expect(result).toEqual({ ok: false, status: 403, message: 'Not authorised to merge' })
})

test('maps other non-OK statuses to a failure result with status', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(502, { error: 'GitHub exploded' })))
  const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  expect(result).toEqual({ ok: false, status: 502, message: 'GitHub exploded' })
})

test('maps a network error to a failure result with null status', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
  const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  expect(result).toEqual({ ok: false, status: null, message: 'Network error' })
})

test('falls back to a generic message when an error body has no error field', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(500, {})))
  const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  expect(result).toEqual({ ok: false, status: 500, message: 'Merge failed (500)' })
})

test('a non-JSON 200 body maps to a failure result instead of throwing', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('merged', { status: 200 })))
  const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  expect(result).toEqual({ ok: false, status: 200, message: 'Invalid merge response' })
})

test.each([null, {}, { merged: false }])(
  'a 200 body without positive merge confirmation maps to a failure result (%j)',
  async (body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, body)))
    const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
    expect(result).toEqual({ ok: false, status: 200, message: 'Invalid merge response' })
  },
)

test('sends a JSON content-type header with the POST', async () => {
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { merged: true, sha: 's' }))
  vi.stubGlobal('fetch', fetchMock)
  await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  const init = fetchMock.mock.calls[0]![1] as { headers: Record<string, string> }
  expect(init.headers).toEqual({ 'content-type': 'application/json' })
})

test('a 200 with merged:true and no sha still succeeds with an empty sha', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, { merged: true })))
  const result = await mergePullRequest('/api/dashboard/merge', 'x', 1, 'sha')
  expect(result).toEqual({ ok: true, sha: '' })
})
