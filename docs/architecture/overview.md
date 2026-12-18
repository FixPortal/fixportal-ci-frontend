# Architecture Overview — `@fix-portal/ci-frontend`

> Derived from the knowledge graphs in `graphify-out/` (agent graph) and
> `.understand-anything/` (human graph). Both are regenerable build artifacts
> (`/graphify --update`, `/understand`) and are git-ignored. This document is the
> hand-curated reading of what those graphs surface — it records the _intent_ and
> the _load-bearing seams_, not a file-by-file inventory.

## What this is

An open-source CI dashboard UI for a GitHub organisation: workflow status, open
pull requests, reviewer signals, ready-to-merge verdicts, deploy/package lanes,
per-repo metrics, and a 24-hour CI trend — all rendered from a backend snapshot
contract with separate guest and privileged admin retrieval paths. The guest
path uses the default endpoint or `snapshotFetcher`; the privileged path uses
`adminSnapshotUrl` or `adminSnapshotFetcher`. The dashboard app can fill the
privileged path with a Microsoft sign-in: it asks the backend
(`GET /api/dashboard/auth`) whether sign-in is on, and if so loads
`@azure/msal-browser` lazily and sends a bearer token with the admin snapshot and
merge calls. It also runs inside the FixPortal IDE (`?embed=fixportal-ide`). It is the presentation
layer for the FixPortal CI backend, extracted so it can be reused independently.
The board has no hard dependency on any FixPortal package: the brand is
injectable and the design tokens are vendored.

Two-tier npm-workspaces monorepo:

| Path                   | Role                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `packages/ci-frontend` | `@fix-portal/ci-frontend` — the publishable React component library                                |
| `apps/dashboard`       | a thin Vite app that consumes the library via the workspace (the runnable demo + deployable image) |

## The spine (data flow)

```
GET {apiBase}/api/dashboard/snapshot
        │
        ▼
  api/types.ts ............... the API contract — centre of gravity
        │                       DashboardSnapshot (whole payload)  ─┐
        │                       RepositorySnapshot[] (per-repo)      │ two tiers
        │                       PullRequest reviewSignals +          │
        │                         readyToMerge (optional)             │
        ▼                                                            │
  api/getDashboardSnapshot.ts  HTTP fetch (204 = "no snapshot yet")  │
  hooks/useDashboardSnapshot.ts  TanStack Query polling;             │
        │                         3 fetcher strategies chosen at     │
        │                         runtime by context (admin / guest / plain URL) ── the auth seam
        ▼                                                            │
  CiBoard.tsx .............. public library entry component          │
        │                     • QueryClientSafeProvider guards against a duplicate
        │                       QueryClient when the host app already has one
        │                     • CiConfigContext + CiAdminContext = DI for data sources,
        │                       storage/scope settings and effective admin state
        ▼                                                            │
  pages/CiBoardContent.tsx . page orchestrator — widest fan-out     │
        │                     public/private repo grouping (buildRepoList)
        ▼                                                            ▼
  components/* ............. board widgets: RepoBoard, SignalChip, CiWeatherBar,
                            PullRequestStepper, PullRequestList, ReviewPills,
                            ReadyToMergePill, RepoFilterBar, RepoMetricsLine,
                            SummaryStrip, RepoSection, JobLaneRow, LegendRow,
                            RepoActivityIndicator
        │
        ▼ (consume RepositorySnapshot + pure helpers)
  lib/* ................... representative pure helpers: computeSummary, flattenOpenPrs,
                            isNoCi, prAgeTone, worstState, dedupeJobLabel, stateLabel,
                            formatCompactNumber, relativeTime, isAllowedHref, prMerge
                            (merge-state keys and the isPrBusy / isRepoMerging predicates)
```

## Load-bearing seams (what the graph gets right)

- **`api/types.ts` is the real centre of gravity**, not any component. Everything
  else is a consumer of the contract it defines. Change a shape here and the
  blast radius is the whole board. `PullRequest.reviewSignals` and
  `PullRequest.readyToMerge` remain optional so newer frontends render older or
  unenriched snapshots without inventing a verdict.
- **`SummaryCount.unavailable` is parsed but never emitted today.** The frontend type
  (`api/types.ts:88`) accepts an optional `unavailable` flag so an unknown count is not
  rendered as a measured zero, but the backend's `SummaryCount(string Key, int Count)`
  (`DashboardModels.cs:112`) has no such field, so the flag is always absent against the
  current backend. It is forward-compatible contract surface, not an observed signal.
- **The snapshot type is two-tiered, and both tiers are load-bearing:**
  `DashboardSnapshot` is the whole payload consumed at the app-shell tier
  (`CiBoard` → `getDashboardSnapshot` → `useDashboardSnapshot`);
  `RepositorySnapshot[]` is the per-repo tier that fans into `RepoBoard` and the
  pure derivation helpers (`computeSummary`, `flattenOpenPrs`, `isNoCi`,
  `RepoActivityIndicator`). Treat them as the two stable interfaces of the lib.
- **The auth/visibility seam lives in `useDashboardSnapshot`**, which selects one
  of three fetcher strategies (admin fetcher, guest fetcher, plain URL) at
  runtime from context. `adminSignal` becomes effective only when an admin URL
  or fetcher is also configured; only then are private repos and admin-only
  controls shown. Safe GitHub links present in the guest snapshot remain
  actionable.
- **`mergeFetcher` is the board's only write path**, added in 3.1.0. Everything else
  here reads a snapshot; this one prop lets an admin host rebase-merge a ready pull
  request from the board. The library never holds a credential: it calls the host's
  callback (or `POST {apiBase}/api/dashboard/merge`), so the token stays server-side
  exactly as it does for the admin snapshot. The default POST carries no credential
  (`usePrMerge.ts:119-121`, `api/mergePullRequest.ts:31`), while the CI backend requires
  `X-Admin-Key` or, with Microsoft sign-in on, a `CiAdmin` bearer token (checked in `HandleMergeAsync`, `DashboardEndpoints.cs`) and its CORS policy allows only `GET`
  (`Program.cs:144`); the shipped nginx adds no key. The default path therefore needs a
  same-origin proxy that injects `X-Admin-Key`, or a custom `mergeFetcher`
  (see `docs/setup-guide.md`). `hooks/usePrMerge.ts` owns the whole of that state — in-flight keys,
  the confirmed-merge set that survives a stale poll, per-repository errors — and hands
  it to presentational components as the `PrMerge` prop defined in `lib/prMerge.ts`.
  `PrMerge` is deliberately NOT exported from `index.ts`: the supported surface is the
  `mergeFetcher` prop, not the internal state shape.
- **"Library, not app" tension is encoded in `QueryClientSafeProvider`** — it
  avoids creating a second TanStack `QueryClient` when the host application
  already provides one. This is the seam that makes the board droppable into a
  foreign app.
- **Styling is injection, not import-coupling.** The board consumes ~15 universal
  CSS custom properties; `tokens.css` (vendored light+dark) and `board.css` are
  shipped as separate distributed artifacts so a host with its own design system
  imports only `board.css`. The brand mark and footer are `ReactNode` props.

## Structural findings worth recording (what raw ranking gets wrong)

- **`relativeTime()` is a false god node.** It ranks high on degree because it is
  imported by `CiWeatherBar`, `SummaryStrip`, `PullRequestStepper`, and others, but it
  is a pure leaf formatter with zero outbound edges and no architectural weight.
  High degree ≠ load-bearing. Do not mistake it for a hub.
- **`isAllowedHref()` is a small but cross-cutting security guard** — an XSS guard
  (blocks `javascript:`/`data:` link injection) shared by external-link components.
  Worth tracking precisely _because_ it is small and easy to forget when adding a
  new external link.
- **`CiBoardContent.tsx` is the genuine orchestration hub** (widest fan-out):
  it wires every hook and widget together and owns the public/private grouping
  logic. This is the file to read first to understand how the board assembles.
- **No import cycles** detected across the library.
- Board widgets and several leaf components use explicit `React.memo` to
  skip re-renders on no-change TanStack Query poll ticks — a deliberate
  performance pattern, not incidental.

## Layers (from the understand-anything graph)

1. **Library Core** — `api/types.ts`, `api/getDashboardSnapshot.ts`, and the `lib/` pure helpers
2. **Library Hooks** — `useDashboardSnapshot`, `usePrMerge`, `useCollapseState`, `useHideNoCi`, `useRepoFilters`
3. **Library Components** — board widgets, `pages/CiBoardContent`, the root entry files (`CiBoard`, `CiAdminContext`, `CiConfigContext`, `DefaultFooter`, `index.ts` barrel)
4. **Library Styles** — `board.css`, `tokens.css`
5. **Dashboard App** — `apps/dashboard` source, HTML shell, app configs
6. **Infrastructure** — `Dockerfile` (multi-stage Node build → nginx serve), `docker-entrypoint.sh` (envsubst nginx template), `nginx.conf.template`, `ci.yml`, `release.yml`
7. **Project Configuration** — root + library build configs (`package.json` ×2, `tsconfig` ×2, `tsup`, `vitest`, `eslint`, `.npmrc`, `.gitattributes`) + `README.md`

## Packaging & deploy

- **Build:** `tsup` emits ESM + `.d.ts` + CSS for the library; `index.ts` is the
  public barrel / export surface. The app is built with Vite.
- **Container:** multi-stage `Dockerfile` (Node 22 Alpine build → nginx Alpine
  serve, port 8080, non-root). `docker-entrypoint.sh` runs `envsubst` over
  `nginx.conf.template` so `BACKEND_URL` is injected at container start
  (`VITE_CI_API_BASE` is a Vite build-time variable, not substituted at start).
- **CI/CD:** `ci.yml` lints, runs workspace tests, typechecks and coverage-gates
  the library, builds lib + app, and pushes the
  image to GHCR on `main`. `release.yml` publishes the npm package (OIDC
  provenance) on `v*` tags. The Docker image is pushed by the `docker` job in
  `ci.yml` on `main`, not by the release workflow.

## Where to start reading

`README.md` → `api/types.ts` (the contract) → `useDashboardSnapshot.ts` (the
fetch + auth seam) → `CiBoard.tsx` (public entry) → `pages/CiBoardContent.tsx`
(orchestration). The `.understand-anything` dashboard tour walks this same path
in 13 steps.
