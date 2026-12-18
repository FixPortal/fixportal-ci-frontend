import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useFixPortalIdeBridge } from './useFixPortalIdeBridge'

type Listener = (event: MessageEvent) => void
let listener: Listener | undefined
const postMessage = vi.fn()
const addEventListener = vi.fn((_kind: 'message', next: Listener) => {
  listener = next
})
const removeEventListener = vi.fn()

afterEach(() => {
  listener = undefined
  postMessage.mockReset()
  addEventListener.mockClear()
  removeEventListener.mockClear()
  vi.unstubAllGlobals()
})

function installWebView(): void {
  vi.stubGlobal('chrome', { webview: { postMessage, addEventListener, removeEventListener } })
}

function hostContext(contextMode: 0 | 1 | 2, repository: string | null) {
  return {
    contractVersion: '1.0',
    kind: 'host.context',
    payload: { contextMode, context: repository === null ? null : { repository } },
  }
}

test('announces a read-only workspace and follows host repository context', () => {
  installWebView()
  const { result } = renderHook(() =>
    useFixPortalIdeBridge({ observedAt: '2026-08-05T12:00:00.000Z' }),
  )

  expect(postMessage).toHaveBeenCalledWith({
    contractVersion: '1.0',
    kind: 'partner.ready',
    authority: 'workspace',
    payload: { capabilities: [], connection: 'Ready', observedAt: '2026-08-05T12:00:00.000Z' },
  })

  act(() => {
    listener?.({ data: hostContext(0, 'FixPortal/fixportal-ide') } as MessageEvent)
  })
  expect(result.current).toBe('FixPortal/fixportal-ide')
})

test('keeps pinned context and clears scope for numeric Global mode', () => {
  installWebView()
  const { result } = renderHook(() => useFixPortalIdeBridge())

  act(() => {
    listener?.({ data: hostContext(1, 'FixPortal/fixportal-ide') } as MessageEvent)
  })
  expect(result.current).toBe('FixPortal/fixportal-ide')
  act(() => {
    listener?.({ data: hostContext(2, null) } as MessageEvent)
  })
  expect(result.current).toBeUndefined()
})

test('clears scope when a valid Follow context has no repository', () => {
  installWebView()
  const { result } = renderHook(() => useFixPortalIdeBridge())

  act(() => {
    listener?.({ data: hostContext(0, 'FixPortal/fixportal-ide') } as MessageEvent)
  })
  act(() => {
    listener?.({
      data: {
        contractVersion: '1.0',
        kind: 'host.context',
        payload: { contextMode: 0, context: { repository: null } },
      },
    } as MessageEvent)
  })
  expect(result.current).toBeUndefined()
})

test('ignores a Follow payload whose context is missing', () => {
  installWebView()
  const { result } = renderHook(() => useFixPortalIdeBridge())

  act(() => {
    listener?.({ data: hostContext(0, 'FixPortal/fixportal-ide') } as MessageEvent)
  })
  act(() => {
    listener?.({
      data: { contractVersion: '1.0', kind: 'host.context', payload: { contextMode: 0 } },
    } as MessageEvent)
  })
  expect(result.current).toBe('FixPortal/fixportal-ide')
})

test('ignores malformed and wrong-version WebView2 messages', () => {
  installWebView()
  const { result } = renderHook(() => useFixPortalIdeBridge())

  expect(addEventListener).toHaveBeenCalledWith('message', expect.any(Function))
  act(() => {
    listener?.({ data: null } as MessageEvent)
  })
  act(() => {
    listener?.({
      data: { contractVersion: '2.0', kind: 'host.context', payload: {} },
    } as MessageEvent)
  })
  act(() => {
    listener?.({
      data: {
        contractVersion: '1.0',
        kind: 'host.context',
        payload: { contextMode: 0, context: {} },
      },
    } as MessageEvent)
  })
  expect(result.current).toBeUndefined()
})

test('does not install a bridge in an ordinary browser', () => {
  const { result } = renderHook(() => useFixPortalIdeBridge())

  expect(result.current).toBeUndefined()
  expect(postMessage).not.toHaveBeenCalled()
  expect(addEventListener).not.toHaveBeenCalled()
})

test('removes the WebView2 listener on unmount', () => {
  installWebView()
  const { unmount } = renderHook(() => useFixPortalIdeBridge())
  unmount()
  expect(removeEventListener).toHaveBeenCalledWith('message', expect.any(Function))
})
