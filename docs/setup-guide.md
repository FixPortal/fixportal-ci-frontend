# The Neophyte's guide to setting up the CI dashboard

No prior knowledge assumed. Pick the section that matches what you want; they are
ordered by effort, and each one stands alone.

The commands below are written for PowerShell in Windows Terminal. Run each
command on its own line.

**What this thing is.** A wall-mountable dashboard showing, for every repository
in a GitHub organisation, whether the build is green, what pull requests are
open, and how things have trended over the last 24 hours. Two pieces: a
**backend** that talks to GitHub and writes a snapshot, and this **frontend**
that draws it. The frontend never talks to GitHub — it only ever reads one JSON
file from the backend.

---

## 1. "Just show me what it looks like" (about a minute)

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and
nothing else. Paste this in a terminal:

```powershell
docker run -p 8080:8080 -e BACKEND_URL=https://ci.fixportal.org ghcr.io/fixportal/fixportal-ci-frontend:latest
```

Open <http://localhost:8080>.

You are looking at the real, live CI status of the FixPortal open-source
repositories, served from a public read-only backend. Nothing was configured and
no account was created.

Press `Ctrl+C` in the terminal to stop it.

> **What just happened:** you ran a small web server that serves the dashboard
> and forwards any request starting with `/api/` to the address in
> `BACKEND_URL`.

---

## 2. "I want it pointed at my own GitHub" (about ten minutes)

This is what most people want. The GitHub connection lives in the **backend**, so
this section is mostly about that repo — it starts both pieces for you.

### Step 1 — get a GitHub token

A token is a password that only permits the specific things you tick.

1. Go to <https://github.com/settings/personal-access-tokens/new> (Settings →
   Developer settings → Personal access tokens → Fine-grained tokens).
2. **Resource owner**: pick the organisation (or your own account) you want on
   the board.
3. **Repository access**: All repositories.
4. Under **Permissions → Repository permissions**, set:
   - **Actions**: Read-only — _required_, this is the build status
   - **Pull requests**: Read-only — for open-PR counts
   - **Contents**: Read-only — for the code metrics. Choose **Read and write** if
     you want admins to merge from the board; the backend's merge endpoint needs
     write access (backend `operator-handoff.md`, `GitHub:Token` row)
   - **Code scanning alerts**: Read-only — only if you configure a CodeQL review pill
   - **Metadata**: Read-only (GitHub ticks this for you)
5. Generate it and copy the token. It is shown **once**.

### Step 2 — start both pieces

```powershell
git clone https://github.com/FixPortal/fixportal-ci-backend.git
```

```powershell
Set-Location fixportal-ci-backend
```

```powershell
Copy-Item .env.example .env
```

Open `.env` in any text editor and fill in two lines:

```dotenv
GITHUB_TOKEN=github_pat_...your token...
GITHUB_OWNER=your-org-or-username
```

> **That file now holds a live credential.** Never commit it, and never paste it
> into an issue, a screenshot or a chat message. The backend repo already ignores
> `.env` in its `.gitignore`, so plain `git add .` will not pick it up — but if
> you copy the file elsewhere, that protection does not travel with it.
>
> If the token is ever exposed, revoke it immediately at
> <https://github.com/settings/personal-access-tokens> and generate a new one.
> Revoking is instant and costs nothing; a leaked read token exposes every
> repository it can see.

Then:

```powershell
docker compose up
```

Open <http://localhost:8082>.

The first snapshot takes a short while to appear — the backend has to walk every
repository. Until then the board says it is waiting for a snapshot. That is
normal, not an error.

> **Leave `Admin__ExposePrivateToGuests` alone.** It is commented out in
> `.env.example` for a reason: it makes the _unauthenticated_ endpoint hand out
> your private repositories to anyone who can reach the port.

Review pills and the Ready-to-merge verdict are optional backend enrichment.
The backend ships with `ReviewSignals:Reviewers` empty, so neither appears until
you configure reviewers in deployment settings. Follow the backend's
[Review signals guide](https://github.com/FixPortal/fixportal-ci-backend#review-signals-reviewsignals);
a CodeQL reviewer also needs the **Code scanning alerts: Read-only** token
permission listed above. The rest of the dashboard works without this setup.

### If something goes wrong

| What you see                                                   | What it means                                                                     | Fix                                                                                            |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Backend container exits with `GitHub:Owner must be configured` | It cannot find your `.env`                                                        | Make sure `.env` sits in the same folder as `docker-compose.yml`, and both lines are filled in |
| Board says "waiting for snapshot" forever                      | The backend has not finished its first pass, or the token lacks **Actions: Read** | Check `docker compose logs backend`                                                            |
| Board loads but your private repos are missing                 | Working as designed — the anonymous endpoint serves public repos only             | Nothing to fix. For an admin view, turn on Microsoft sign-in (below) or see section 3          |

**The stock image shows the public board until you turn on Microsoft sign-in.**
Without it the image has no admin snapshot source, and its nginx forwards no
`X-Admin-Key` (`nginx.conf.template`), so it cannot show private repositories or
merge. With sign-in on, the board adds a **Sign in** button; an account holding
the `CiAdmin` role then gets private repositories and merge controls, using a
Microsoft bearer token the browser sends to the backend. On the backend side,
private repositories come only from `GET /api/dashboard/snapshot/admin` and merges
only through `POST /api/dashboard/merge`. Besides a bearer token those endpoints
accept an `X-Admin-Key` header matching the backend's `Admin__AdminKey` setting
(`Admin:AdminKey`, at least 16 characters; empty means no key is accepted). The
backend's `docker-compose.yml` does not pass `Admin__AdminKey` through, so add it
to the backend service's `environment` yourself if you use it. The key must stay on
the server: put it in a same-origin proxy or in your own `adminSnapshotFetcher` /
`mergeFetcher` backend, never in browser code. See the backend's
`operator-handoff.md` for the full setting list.

### Turn on Microsoft sign-in

Sign-in is optional and off by default. The board asks the backend
(`GET /api/dashboard/auth`) at start whether it is on, so the image needs no
build-time setting. If the backend answers 204 or cannot be reached, the board
stays public.

1. In the Microsoft Entra admin center, go to **App registrations** and choose
   **New registration**. Set **Supported account types** to single tenant.
2. Under **Authentication**, add a **Single-page application** platform with the
   redirect URI `<your origin>/auth` (for example `https://ci.example.org/auth`).
   For the local compose setup also add `http://localhost:8082/auth`.
3. Under **Expose an API**, set the **Application ID URI** to `api://<client id>`
   (the default suggestion), then add a scope named `access_as_user`.
4. Under **Manifest**, set `requestedAccessTokenVersion` to `2` (v2 access tokens).
5. Under **App roles**, create a role with the value `CiAdmin` and **Allowed member
   types** set to users and groups.
6. Under **Enterprise applications**, open the same application, choose **Users and
   groups**, and assign `CiAdmin` to each person who may see private repositories
   and merge.
7. Copy the **Application (client) ID** and **Directory (tenant) ID** from the
   registration's **Overview** page. Set both in the `.env` beside the backend's
   `docker-compose.yml` as `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID`; the compose file
   forwards them to the backend as `Entra__TenantId` and `Entra__ClientId`. Set both
   or neither: the backend refuses to start with only one.
8. Recreate the backend container with `docker compose up -d backend`, then reload the
   page. `docker compose restart` keeps the old environment, so it does not pick up
   the new settings. The board now shows **Sign in**.

A role assigned after someone has signed in does not appear until they choose
**Sign out** and sign in again. The nginx image allows the browser to reach
`https://login.microsoftonline.com` for this and nothing else new. The board only
reads whether the account holds the role; the backend checks it on every admin request.

---

## 3. "I want the board inside my own React app"

Install the package. No token or registry setup is needed: it is on public npm,
has no bundled runtime dependencies, and uses the three peer dependencies your
app supplies.

```powershell
npm install @fix-portal/ci-frontend @tanstack/react-query react react-dom
```

```tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CiBoard } from '@fix-portal/ci-frontend'
import '@fix-portal/ci-frontend/tokens.css'
import '@fix-portal/ci-frontend/board.css'

const queryClient = new QueryClient()

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <CiBoard adminSignal={false} apiBase="https://your-backend.example.com" />
    </QueryClientProvider>
  )
}
```

Three things people trip over, all covered in the
[main README](../README.md#styling):

- If you already have your own design system, import **only** `board.css` and the
  board adopts your colours automatically.
- The built-in Light / Dark / System selector changes only the board's `.ci-page`
  container. It does not change the host document's theme.
- If you write tests that render this component under jsdom, you need two small
  stubs. jsdom does not implement `ResizeObserver` or `window.matchMedia`.

**Letting admins merge from the board.** In the admin view every ready pull
request's verdict pill is a rebase-merge button, and a per-repository
`Merge all (oldest first)` button appears once two are ready. By default the
button posts to `{apiBase}/api/dashboard/merge`; pass a `mergeFetcher` to send
the request through your own server instead. Merges run per pull request, so one
in progress does not block the rest of the board. `Merge all` works through the
repository's ready pull requests oldest first, whatever order the board lists them
in, so each merge rebases the newer ones rather than the other way round:

```tsx
<CiBoard
  adminSignal={isSignedIn}
  apiBase="https://your-backend.example.com"
  adminSnapshotFetcher={fetchAdminSnapshot}
  mergeFetcher={async (repo, pullNumber, headSha) => {
    const response = await fetch('/api/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repo, pullNumber, headSha }),
    })
    if (!response.ok) {
      return { ok: false, status: response.status, message: 'Merge failed' }
    }
    const body = await response.json()
    return { ok: true, sha: body.sha }
  }}
/>
```

Return a `MergeResult` — `{ ok: true, sha }` or
`{ ok: false, status, message }` — and resolve it for failures too rather than
throwing or returning the raw response body. The board renders `message`
inline beside the repository; a resolved value that has no `ok` field reads as
a failure with nothing to show. If the callback does throw, the board catches it and
displays the error's `message` instead, so keep that text safe to show an admin.

The callback runs in the browser, so send the request to **your own server** and
attach the credential there. Omit `mergeFetcher` and the board posts
`{ repo, pullNumber, headSha }` to `{apiBase}/api/dashboard/merge` with only a
`content-type` header (`mergePullRequest.ts:31`). The CI backend rejects that
with 401 unless the request carries `X-Admin-Key` or, when Microsoft sign-in is on, a bearer token for an account with the `CiAdmin` role (checked in `HandleMergeAsync`, `DashboardEndpoints.cs`),
its CORS policy allows only `GET` (`Program.cs:144`), and the shipped nginx adds
credential. So the default path cannot succeed on its own: you need Microsoft sign-in (the dashboard app does this for you), a
**same-origin proxy that injects `X-Admin-Key`**, or a custom `mergeFetcher`
that calls your own server. Either way the frontend never sees the key. The
controls appear only for an effective admin — `adminSignal` alone does nothing
without an admin snapshot source.

A minimal nginx proxy for the default path, served from the same origin as the
board. It fails closed: the `return 403;` refuses every caller until you replace
it with your own authentication, because the key grants merge rights to anyone
who can call this location.

```nginx
location = /api/dashboard/merge {
    # Replace this line with your own authentication (auth_request, mTLS,
    # VPN allow-list, ...) before enabling the proxy below.
    return 403;

    # proxy_pass https://your-backend.example.com;
    # proxy_set_header X-Admin-Key "<value of the backend's Admin__AdminKey>";
    # proxy_set_header Host $proxy_host;
    # proxy_ssl_server_name on;
}
```

Keep the real key in a secret-managed include file rather than in a committed
config. The same approach, pointed at `/api/dashboard/snapshot/admin`, serves
`adminSnapshotUrl`.

---

## 4. "I want to change the code"

You need **Node with npm 11.10 or newer** (root `package.json` `engines.npm`;
`.npmrc` sets `min-release-age`, an npm 11.10+ option; CI runs Node 24) and
nothing else — no tokens, no private packages.

```powershell
git clone https://github.com/FixPortal/fixportal-ci-frontend.git
```

```powershell
Set-Location fixportal-ci-frontend
```

```powershell
npm install
```

```powershell
npm run dev
```

That serves the app on <http://localhost:5173> and rebuilds as you edit.

By default the dev server proxies `/api` to `http://localhost:5049`
(`apps/dashboard/vite.config.ts:9-12`), which is the port the backend's
`docker-compose.yml` publishes. With a backend running there you need no
configuration, and no CORS setup, because the browser only calls the dev
server's own origin.

To use a backend at a different address, copy `apps/dashboard/.env.example` to
`apps/dashboard/.env` and set `VITE_CI_API_BASE` to its origin.

> **Only for a non-default backend.** When `VITE_CI_API_BASE` points elsewhere,
> the browser calls the backend from a different address than the dev server,
> and browsers block that unless the backend explicitly permits it. Start your
> backend with `Cors__AllowedOrigins__0=http://localhost:5173`. If you skip this
> the board just says "Dashboard unavailable" while the network tab shows
> perfectly good `200` responses. This does not affect the default proxy or the
> Docker setup, where both are served from one address.

Before opening a pull request, run the whole gate in one command:

```powershell
npm run verify
```

It chains the dependency audit, the format check, lint, the tests (including the
`scripts/` tests), the typecheck, coverage and both builds, which are the gates
CI runs.

---

## Which piece do I actually need?

| I want to...              | Repo                             | Section |
| ------------------------- | -------------------------------- | ------- |
| Look at a working example | neither, just Docker             | 1       |
| Watch my own org's CI     | `fixportal-ci-backend`           | 2       |
| Put the board in my app   | `@fix-portal/ci-frontend` on npm | 3       |
| Improve the board itself  | this repo                        | 4       |

## Words used here

- **Backend** — the service that logs into GitHub and produces the snapshot.
- **Frontend** — this repo; draws the snapshot. Never sees your token.
- **Snapshot** — one JSON document describing every repo's current state. The
  board fetches it from `/api/dashboard/snapshot` and re-fetches periodically.
- **`BACKEND_URL`** — where the frontend's server forwards `/api/` calls. Must
  have no trailing slash.
- **`adminSignal`** — a prop. `false` gives the public read-only view; `true`
  enables private repositories and admin-only controls only when
  `adminSnapshotUrl` or `adminSnapshotFetcher` is also configured. Safe links
  supplied by the guest snapshot remain clickable. Derive the signal from your
  own app's login state — it is a display switch, not a security control. The
  backend decides what it is willing to serve.
