export interface AuthConfig {
  tenantId: string
  clientId: string
  scope: string
}

const TIMEOUT_MS = 5000

function isAuthConfig(value: unknown): value is AuthConfig {
  if (!value || typeof value !== 'object') return false
  const { tenantId, clientId, scope } = value as Record<string, unknown>
  return [tenantId, clientId, scope].every((v) => typeof v === 'string' && v.length > 0)
}

/** Null means sign-in is off or unavailable; the public board still works. */
export async function fetchAuthConfig(apiBase: string): Promise<AuthConfig | null> {
  try {
    const response = await fetch(`${apiBase}/api/dashboard/auth`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.status !== 200) return null
    const body: unknown = await response.json()
    return isAuthConfig(body) ? body : null
  } catch {
    return null
  }
}
