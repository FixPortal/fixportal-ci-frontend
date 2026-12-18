import type { CiConfig, DashboardSnapshot } from '@fix-portal/ci-frontend'

// The library does not export MergeResult; derive it from the fetcher it accepts.
type MergeResult = Awaited<ReturnType<NonNullable<CiConfig['mergeFetcher']>>>

export function createAdminApi(apiBase: string, getToken: () => Promise<string>) {
  const authorise = async () => ({ Authorization: `Bearer ${await getToken()}` })

  const adminSnapshotFetcher = async (): Promise<DashboardSnapshot | null> => {
    const response = await fetch(`${apiBase}/api/dashboard/snapshot/admin`, {
      headers: await authorise(),
    })
    if (response.status === 204) return null
    if (!response.ok) throw new Error(`Admin snapshot failed: ${response.status}`)
    return (await response.json()) as DashboardSnapshot
  }

  const mergeFetcher = async (
    repo: string,
    pullNumber: number,
    headSha: string,
  ): Promise<MergeResult> => {
    try {
      const response = await fetch(`${apiBase}/api/dashboard/merge`, {
        method: 'POST',
        headers: { ...(await authorise()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo, pullNumber, headSha }),
      })
      const body = (await response.json().catch(() => null)) as {
        sha?: unknown
        error?: unknown
      } | null
      if (response.ok) return { ok: true, sha: typeof body?.sha === 'string' ? body.sha : '' }
      let message =
        typeof body?.error === 'string' ? body.error : `Merge failed (${response.status})`
      if (response.status === 401 || response.status === 403) message = 'Not authorised to merge'
      return { ok: false, status: response.status, message }
    } catch {
      return { ok: false, status: null, message: 'Network error' }
    }
  }

  return { adminSnapshotFetcher, mergeFetcher }
}
