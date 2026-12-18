import { useEffect, useState } from 'react'

interface WebViewPort {
  postMessage(message: unknown): void
  addEventListener(kind: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(kind: 'message', listener: (event: MessageEvent) => void): void
}

interface BridgeOptions {
  observedAt?: string
}

declare global {
  interface Window {
    chrome?: { webview?: WebViewPort }
  }
}

function readRepositoryScope(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const message = value as { contractVersion?: unknown; kind?: unknown; payload?: unknown }
  if (message.contractVersion !== '1.0' || message.kind !== 'host.context') return undefined
  const payload = message.payload
  if (!payload || typeof payload !== 'object') return undefined
  const { contextMode, context } = payload as Record<string, unknown>
  if (contextMode === 2) return ''
  if (contextMode !== 0 && contextMode !== 1) return undefined
  if (context === null) return ''
  if (!context || typeof context !== 'object') return undefined
  const repository = (context as { repository?: unknown }).repository
  if (repository === null) return ''
  return typeof repository === 'string' ? repository : undefined
}

/** Bounded WebView2-only bridge for the read-only IDE CI workspace. */
export function useFixPortalIdeBridge({ observedAt }: BridgeOptions = {}): string | undefined {
  const [repositoryScope, setRepositoryScope] = useState<string | undefined>()
  const [observation] = useState(
    // eslint-disable-next-line no-restricted-syntax -- wall-clock stamp for the host handshake, injectable via observedAt in tests
    () => observedAt ?? new Date().toISOString(),
  )

  useEffect(() => {
    const webview = window.chrome?.webview
    if (!webview) return undefined

    const receive = (event: MessageEvent) => {
      const next = readRepositoryScope(event.data)
      if (next === undefined) return
      setRepositoryScope(next || undefined)
    }

    webview.postMessage({
      contractVersion: '1.0',
      kind: 'partner.ready',
      authority: 'workspace',
      payload: { capabilities: [], connection: 'Ready', observedAt: observation },
    })
    webview.addEventListener('message', receive)
    return () => {
      webview.removeEventListener('message', receive)
    }
  }, [observation])

  return repositoryScope
}
