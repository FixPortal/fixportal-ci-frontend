# Changelog

All notable changes to `@fix-portal/ci-frontend` are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
package adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries begin at 3.0.0. Earlier history is deliberately not backfilled: it was removed
at the first public cut, which marks where changelog discipline starts rather than
making a claim about what came before. `npm view @fix-portal/ci-frontend versions`
lists every published release.

## [Unreleased]

### Changed

- A merge failure that a host's `mergeFetcher` throws is now shown inline on the board
  with the error's `message`, instead of rejecting the call. Hosts that relied on an
  unhandled-rejection handler no longer see these failures there, and the message text
  reaches the admin UI, so keep it free of anything you would not show an admin.
- "Merge all" skips a PR that another merge already owns, and it still refreshes the
  snapshot after a first-merge failure. Its "Merged N of M" total counts only the PRs it
  attempted.
- The repository filter no longer writes to storage when the board mounts.
- "Merge all (oldest first)" and the oldest-first PR list now order by the instant a PR
  was opened, so timestamps that mix UTC offsets or fractional-second precision sort
  correctly. An unparseable timestamp sorts last.
- A board limited by `repositoryScope` to a repository that a non-admin cannot see now
  says so and suggests signing in, instead of "No repositories found."
- Draft PR cards are no longer dimmed, which left their small text below WCAG AA
  contrast. They keep the "draft" label and gain a dashed left edge.

### Fixed

- A snapshot that is briefly absent (the backend's 204 before its first pass, or a
  fetcher that resolves `null`) no longer resets merge state. Only a change from one
  organisation to another does. A finished merge is no longer dropped and a queue no
  longer abandoned, and a second click can no longer send a duplicate request while the
  first is still pending, including after an organisation round trip.
- Arrow keys keep paging the open-PR stepper after a merge attempt, after Prev or Next
  reaches the end of the list, and after a merge error is dismissed. Each of these
  dropped keyboard focus out of the dialog.

## [3.7.1] - 2026-10-18

### Fixed

- The failed-runs popover now shows the repository on its own line with the branch and
  age beneath it, drops the default "CI" workflow name, and widens to fit its text
  instead of wrapping inside a fixed 320px.

## [3.7.0] - 2026-10-18

### Added

- Failing hours in the CI health strip are now buttons. Clicking one opens a popover
  listing the runs that failed in that hour (repository, branch, age, link to the run),
  built from the runs already in the snapshot. When no loaded run matches, the popover
  says so. The strip is `role="group"` when interactive, since `role="img"` hides its
  children from assistive technology.

## [3.6.2] - 2026-10-16

### Fixed

- Respect the host's guest role when an admin snapshot fetcher remains configured,
  including after an admin-to-guest switch.

## [3.6.1] - 2026-09-30

### Fixed

- Removed parent opacity from muted status chips so their small labels retain AA
  contrast. Shape and outline continue to distinguish unknown and pending states.

## [3.6.0] - 2026-09-16

Minor rather than patch: the `box-sizing` change below alters the board's rendered
width in any host that does not apply a global border-box reset (1148px → 1100px).
That is a visible change on a consumer's page, so it is not a silent fix.

### Fixed

- The board's header and footer now inset their contents to the same column as
  `.dashboard-page` instead of a flat `--space-6`, so the header lockup lines up
  with the cards beneath it. The bars stay full-bleed; only their padding grows.
  The two previously drifted apart as the viewport widened — measured 373px out at
  1860px standalone, 124px embedded in a host. Driven by one new `--ci-measure`
  token on `.ci-page`.
- `.dashboard-page` now sets `box-sizing: border-box` unconditionally. It was set
  only below 720px, so above that the box model followed the HOST's reset: 1100px
  wide in a host with a global border-box reset, 1148px in one without. The board
  now measures the same in any host.
- The in-board footer follows the body down to `--space-4` below 720px. It had
  kept `--space-6` while the body and header both dropped, leaving its content 8px
  inside theirs on phone widths.

## [3.5.1] - 2026-09-14

**No library change.** Nothing under `packages/ci-frontend/src` that reaches the
published bundle differs from 3.5.0; the diff is the dev toolchain (Vitest 5,
Playwright 1.63, ESLint 10.10 and the plugins that moved with them) plus the two
static-analysis fixes those bumps required — a `Matchers` type augmentation for
Vitest 5, which tsup does not emit into `dist`, and an ESLint override.

Cut deliberately rather than left to ride on the next feature release: the release
workflow's own gate — `npm run verify`, the package and container smokes, and the
backend contract test — runs only on a `v*` tag, so 3.5.0 was the last commit that
exercised it and it had never run on the new toolchain. Publishing is the only way
to find that out before a release that matters.

## [3.5.0] - 2026-09-14

### Changed

- `Merge all` now merges the oldest ready PR first. The board still lists newest
  first, but merging in that order rebases every older PR underneath each merge,
  so each subsequent merge is the one most likely to have gone stale. The button
  reads `Merge all (oldest first)` so the order is visible before the click.

## [3.4.3] - 2026-09-10

### Fixed

- `mergeFetcher` now receives `headSha` as a third argument. 3.4.2 threaded
  `headSha` to the library's own default fetch path, but a host supplying its
  own `mergeFetcher` (proxying merges through its own backend) had no way to
  forward the field the CI backend requires, so the `Head SHA is required.`
  error persisted for any host using a custom fetcher. Non-breaking: an
  existing two-argument `mergeFetcher` implementation still satisfies the
  type and keeps working, it just never sees the new argument.

## [3.4.2] - 2026-09-09

### Fixed

- The merge request sent to the default `/api/dashboard/merge` endpoint now includes
  `headSha`. The backend has required it since 2026-08-24 to guard against merging a
  stale head; the board never sent it, so every "Ready to Merge" click failed with
  `Head SHA is required.`. `usePrMerge`'s `mergeOne`/`mergeAll` now take the PR's
  `headSha` and thread it through; `mergeFetcher`'s public `(repo, pullNumber)`
  signature is unchanged. A ready PR with no `headSha` recorded yet renders no merge
  button (and is skipped by Merge all) rather than silently sending an empty one.

## [3.4.1] - 2026-09-09

### Fixed

- The merge response is now validated for a `merged: true` field before it is treated
  as success. A 200 response whose body was well-formed JSON but not the expected
  shape previously read as a successful merge with a blank SHA.
- `usePrMerge` now resets its merge/error/receipt state when the snapshot's org
  changes, and in-flight merges from the previous org no longer write into the new
  org's state on completion.
- The `PullRequestStepper` merge-error banner is no longer dismissed when paging
  between PRs within the same repo — only when leaving the repo the error belongs to.
- The `open-prs` summary count in the admin view is now derived from the visible PR
  list rather than the raw snapshot, so it matches the PRs the stepper can actually page
  through.

## [3.4.0] - 2026-09-06

### Added

- A `Running` chip in the CI Status filter group, left of `Failing`. It selects repos whose
  worst workflow state is `running`, which previously belonged to no bucket at all and so
  disappeared the moment any CI-status chip was pressed. Precedence follows the card's own
  activity dot: a repo with one failing and one running workflow still buckets as failing.

### Changed

- Merging is one click again. The `Ready to merge` pill and `Merge all` fire on the first
  click, as they did before 3.3.0; the two-step arm-then-confirm added there is removed.
  The confirmation came from a review sweep over destructive flows rather than from the
  board's own needs: the backend has already certified the PR ready, the merge is a rebase
  merge into `main`, and GitHub's own merge button asks for no confirmation either. 3.3.0's
  actual defect -- a host `window.confirm()` the browser could answer on the viewer's
  behalf -- stays fixed, because nothing now sits between the click and the merge. Hosts
  must still not reintroduce a dialog in `mergeFetcher`.
- `Merge all` now reads `Merging...` and announces politely while a merge in its repo is in
  flight, matching the `Ready to merge` pill it shares its livery with. It was already
  disabled for the duration, but kept its idle label, which read as a dead button.

## [3.3.0] - 2026-09-03

### Changed

- Merging now confirms in the control itself. The `Ready to merge` pill and `Merge all` take
  two clicks: the first arms the button and relabels it, the second performs the merge. An
  armed button stands down on blur, and on its own after five seconds. Hosts that wrapped
  `mergeFetcher` in `window.confirm()` should drop that dialog: a browser-suppressed
  `confirm()` returns false with nothing shown, which reached the board as an ordinary merge
  failure and was indistinguishable from one GitHub refused.

## [3.2.0] - 2026-09-02

### Added

- `CiBoard` accepts a controlled `theme?: 'light' | 'dark'` prop. When set, the board writes
  `data-theme` onto its own `.ci-page` container and the internal theme switcher (with its
  localStorage persistence) stays unmounted, so an embedded host shell owns the mode with a
  single writer. Absent prop keeps the previous uncontrolled behaviour unchanged.

## [3.1.3] - 2026-08-31

### Fixed

- `button.chip` no longer strips border, background, and padding from chips rendered as a
  `<button>` (e.g. the `Merge all` pill), which previously rendered as bare unstyled text.

## [3.1.2] - 2026-08-29

### Fixed

- A merge in progress no longer disables merge controls board-wide: only the pill being
  merged (and, during `Merge all`, the rest of that repository's ready pills) stands down,
  so merges in other repositories can be started while one is in flight.
- Merge failures are retained per repository, so a second failure elsewhere on the board no
  longer replaces the first.
- Opening the pull-request stepper on a repository whose merge has just failed keeps that
  error on screen instead of clearing it.

## [3.1.1] - 2026-08-28

### Fixed

- Successful single and batch merges immediately reconcile the open-PR count, filters, summary, and merge pills while the backend snapshot catches up.
- Merge controls keep an explicit in-progress state, show a short merged receipt, release their busy guard when host callbacks throw, and bound retained merge state.
- Display-only Ready-to-merge pills retain their original tooltip while merged receipts remain visible to non-admin viewers.

## [3.1.0] - 2026-08-26

### Added

- Admin hosts can supply `mergeFetcher` to rebase-merge ready pull requests without exposing server credentials to the browser.
- Ready pull requests render as actionable merge pills for admins, with per-repository `Merge all` when at least two are ready.

### Changed

- The vendored dark `--warn-text` token is re-synced to the shared design source (`#fcd34d`).

### Fixed

- Merge failures remain scoped to their repository, refresh stale snapshots, and never throw on malformed responses.
- The design-token drift check now verifies both explicit-dark and OS-dark blocks.

## [3.0.0]

**No library change.** Relative to 2.7.0 this release alters nothing under
`packages/ci-frontend/src`: the whole diff is the removed changelog, one README line,
and the version itself. It carries no breaking change and needs no migration - the
major was cut alongside the repository going public, not to signal an API break.
Recorded because a published major with no entry reads as a migration a consumer has
to go and find.
