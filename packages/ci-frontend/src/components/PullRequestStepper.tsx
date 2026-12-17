import { useEffect, useRef, useState } from 'react'
import type { OpenPr } from '../lib/flattenOpenPrs'
import type { PrMerge } from '../lib/prMerge'
import { isPrBusy, prMergeKey } from '../lib/prMerge'
import { formatRelativeTime } from '../lib/relativeTime'
import { prAgeTone } from '../lib/prAgeTone'
import { isAllowedHref } from '../lib/isAllowedHref'
import { ReviewPills } from './ReviewPills'
import { ReadyToMergePill } from './ReadyToMergePill'
export function PullRequestStepper({
  prs,
  onClose,
  isAdmin,
  merge,
}: {
  prs: OpenPr[]
  onClose: () => void
  isAdmin?: boolean
  merge?: PrMerge
}) {
  const [i, setI] = useState(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  // Background CI polling can shrink `prs` while the stepper is open (e.g. the
  // PR being viewed just merged). Clamp against the live length so `pr` never
  // reads undefined — an undefined read would return null and unmount the
  // <dialog> WITHOUT firing onClose, wedging the parent's stepperOpen at true
  // and permanently breaking the Open-PRs button for the session.
  const safeIndex = Math.min(i, Math.max(0, prs.length - 1))
  const pr = prs[safeIndex]

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null
    const dlg = dialogRef.current
    dlg?.showModal()
    dlg?.focus()
    return () => {
      const el = previouslyFocused
      if (
        el &&
        document.body.contains(el) &&
        !('disabled' in el && (el as HTMLElement & { disabled?: boolean }).disabled)
      ) {
        el.focus()
      } else {
        document.querySelector<HTMLElement>('.dashboard-page')?.focus({
          preventScroll: true,
        })
      }
      dlg?.close()
    }
  }, [])

  // A control that disables itself or unmounts (merge, Prev/Next, Dismiss) drops
  // browser focus to <body>, where the dialog's arrow keys cannot hear it. Runs
  // after every render because any of them can do it; the :disabled check is
  // needed because the browser drops focus only after this effect has run.
  useEffect(() => {
    const active = document.activeElement
    const dlg = dialogRef.current
    if (active === document.body || (active?.matches(':disabled') && dlg?.contains(active))) {
      dlg?.focus()
    }
  })

  // If the list drains entirely, there is nothing to step through — close via
  // the callback so the parent resets stepperOpen, rather than silently
  // rendering null and leaving a dangling open flag.
  useEffect(() => {
    if (prs.length === 0) onClose()
  }, [prs.length, onClose])

  // A merge error belongs to the repo it failed in — clear it when paging to a
  // different repo, but never on a same-repo re-render (that would wipe the error
  // the moment a failed merge sets it). dismissError is read through a ref so
  // the paging effect always calls the current callback without listing it as
  // a dependency (a fresh identity would retrigger a dismiss on every merge
  // state change, wiping the error it just set).
  const dismissError = merge?.dismissError
  const dismissRef = useRef(dismissError)
  useEffect(() => {
    dismissRef.current = dismissError
  }, [dismissError])
  // Errors are keyed by repo, so paging within that repo keeps the alert relevant.
  // Seeded undefined, not with the first PR's repo: the effect also runs on
  // mount, and dismissing there would wipe an error the opening PR's repo
  // already earned — the stepper reopened on the PR whose merge just failed.
  const shownRepo = useRef<string | undefined>(undefined)
  useEffect(() => {
    const departing = shownRepo.current
    shownRepo.current = pr?.repo
    if (departing !== undefined && departing !== pr?.repo) dismissRef.current?.(departing)
  }, [pr?.repo, pr?.number])

  if (!pr) return null
  const prHref = isAllowedHref(pr.htmlUrl)
  const key = prMergeKey(pr.repo, pr.number)
  const headSha = pr.headSha

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      className="pr-modal"
      aria-label="Open pull requests"
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect()
          const isInDialog =
            rect.top <= e.clientY &&
            e.clientY <= rect.top + rect.height &&
            rect.left <= e.clientX &&
            e.clientX <= rect.left + rect.width
          if (!isInDialog) onClose()
        }
      }}
      // Left/Right arrow paging, scoped to the dialog. Escape closes via the
      // native cancel event above.
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') setI(Math.min(safeIndex + 1, prs.length - 1))
        if (e.key === 'ArrowLeft') setI(Math.max(safeIndex - 1, 0))
      }}
    >
      <div className="pr-modal__top">
        <span className="pr-modal__title">Open pull requests</span>
        <span className="pr-modal__counter">
          {safeIndex + 1} / {prs.length}
        </span>
        <button type="button" className="pr-modal__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div
        className={`pr-card pr-card--${prAgeTone(pr.createdAt)}${pr.isDraft ? ' pr-card--draft' : ''}`}
      >
        <div className="pr-card__head">
          <span className="pr-card__repo">{pr.repo}</span>
          <span className="pr-card__num">#{pr.number}</span>
          <span className="pr-card__meta">
            {formatRelativeTime(pr.createdAt)} · {pr.isDraft ? 'draft' : 'ready'}
          </span>
        </div>
        <div className="pr-card__title">{pr.title}</div>
        {/* Above the per-reviewer pills: the verdict comes first, the evidence after.
            No wrapper -- it renders nothing at all unless the PR is ready, and
            .review-pills below is block-level so the pill keeps its own line. */}
        <ReadyToMergePill
          ready={pr.readyToMerge}
          prNumber={pr.number}
          onMerge={
            isAdmin && merge && headSha
              ? () => {
                  void merge.mergeOne(pr.repo, pr.number, headSha)
                }
              : undefined
          }
          merging={merge?.merging.has(key) ?? false}
          merged={merge?.merged.has(key)}
          busy={merge ? isPrBusy(merge.merging, pr.repo, pr.number) : false}
        />
        {isAdmin && merge?.errors.has(pr.repo) && (
          <span className="pr-card__merge-error" role="alert">
            {merge.errors.get(pr.repo)}
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => {
                merge.dismissError(pr.repo)
              }}
            >
              ✕
            </button>
          </span>
        )}
        <ReviewPills signals={pr.reviewSignals} />
        <div className="pr-card__foot">
          <span className="pr-card__author">@{pr.author}</span>
          {prHref !== '#' ? (
            <a className="pr-card__gh" href={prHref} target="_blank" rel="noopener noreferrer">
              Open on GitHub ↗
            </a>
          ) : (
            <span className="pr-card__gh pr-card__gh--static">Open on GitHub</span>
          )}
        </div>
      </div>
      {/* One PR needs no nav — the '1 / 1' counter already says so; two disabled
          buttons would just be dead chrome. */}
      {prs.length > 1 && (
        <div className="pr-modal__nav">
          <button
            type="button"
            onClick={() => {
              setI(Math.max(safeIndex - 1, 0))
            }}
            disabled={safeIndex === 0}
          >
            ‹ Prev
          </button>
          <button
            type="button"
            onClick={() => {
              setI(Math.min(safeIndex + 1, prs.length - 1))
            }}
            disabled={safeIndex === prs.length - 1}
          >
            Next ›
          </button>
        </div>
      )}
    </dialog>
  )
}
