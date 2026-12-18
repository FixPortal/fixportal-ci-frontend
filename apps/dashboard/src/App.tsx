import { useMemo, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CiBoard } from '@fix-portal/ci-frontend'
import { readAdminSignal } from './readAdminSignal'
import { SessionBar } from './SessionBar'
import { createAdminApi } from './auth/adminApi'
import type { AdminSession } from './auth/entraSession'
import { useFixPortalIdeBridge } from './useFixPortalIdeBridge'

const queryClient = new QueryClient()
const apiBase = import.meta.env.VITE_CI_API_BASE ?? ''

interface AppProps {
  readonly session: AdminSession | null
}

export function App({ session }: AppProps) {
  const embedded = new URLSearchParams(window.location.search).get('embed') === 'fixportal-ide'
  return (
    <QueryClientProvider client={queryClient}>
      {session && <SessionBar session={session} />}
      {embedded ? <EmbeddedBoard session={session} /> : <Board session={session} />}
    </QueryClientProvider>
  )
}

function Board({
  session,
  embedded = false,
  repositoryScope,
}: AppProps & { embedded?: boolean; repositoryScope?: string }) {
  const [standaloneAdmin] = useState(readAdminSignal)
  const adminSignal = session ? session.isAdmin : standaloneAdmin
  const adminApi = useMemo(
    () => (session?.isAdmin ? createAdminApi(apiBase, () => session.getToken()) : null),
    [session],
  )

  // Embedded, the IDE owns the brand: keep a real h1 name (an empty heading fails
  // WCAG) but hide it, and drop the footer.
  const embedProps = embedded
    ? {
        logo: <span className="sr-only">CI dashboard</span>,
        footerSlot: <></>,
        storageNamespace: 'fixportal-ide-embed',
        repositoryScope,
      }
    : {}

  return (
    <CiBoard adminSignal={adminSignal} apiBase={apiBase} {...(adminApi ?? {})} {...embedProps} />
  )
}

function EmbeddedBoard({ session }: AppProps) {
  const repositoryScope = useFixPortalIdeBridge()
  return <Board session={session} embedded repositoryScope={repositoryScope} />
}
