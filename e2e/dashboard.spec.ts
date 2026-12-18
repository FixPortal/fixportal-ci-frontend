import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

const snapshot = {
  refreshedAt: '',
  org: 'FixPortal',
  repositories: [
    {
      name: 'fixportal-ci-frontend',
      htmlUrl: 'https://github.com/FixPortal/fixportal-ci-frontend',
      private: false,
      workflows: [
        {
          name: 'CI',
          file: 'ci.yml',
          state: 'success',
          lastRun: {
            status: 'completed',
            conclusion: 'success',
            htmlUrl: 'https://github.com/FixPortal/fixportal-ci-frontend/actions',
            title: 'CI frontend audit',
            runNumber: 42,
            branch: 'main',
            event: 'push',
            updatedAt: '2026-07-16T09:00:00Z',
          },
        },
      ],
      pullRequests: [
        {
          number: 314,
          title: 'Close release-readiness gaps',
          author: 'fixportal-maintainer',
          htmlUrl: 'https://github.com/FixPortal/fixportal-ci-frontend/pull/314',
          isDraft: false,
          createdAt: '2026-07-15T10:00:00Z',
          reviewSignals: [
            {
              name: 'CodeRabbit',
              state: 'clean',
              htmlUrl: 'https://github.com/FixPortal/fixportal-ci-frontend/pull/314',
            },
            {
              name: 'Gitar',
              state: 'clean',
              htmlUrl: 'https://github.com/FixPortal/fixportal-ci-frontend/pull/314',
            },
          ],
          readyToMerge: true,
        },
      ],
      metrics: {
        nloc: 4200,
        avgComplexity: 2.4,
        functionCount: 180,
        highComplexityCount: 1,
        computedAt: '2026-07-16T09:00:00Z',
      },
      deploys: [],
      packages: [],
    },
  ],
  summary: [
    { key: 'passing', count: 1 },
    { key: 'failing', count: 0 },
    { key: 'running', count: 0 },
    { key: 'no-ci', count: 0 },
  ],
  lastMergedPr: null,
  ciTrend: [],
}

async function openDashboard(
  page: Page,
  holdResponse = false,
  refreshedAt = new Date().toISOString(),
) {
  let release!: () => void
  const responseReady = new Promise<void>((resolve) => {
    release = resolve
  })
  if (!holdResponse) release()
  await page.route('**/api/dashboard/auth', (route) => route.fulfill({ status: 204 }))
  await page.route('**/api/dashboard/snapshot', async (route) => {
    await responseReady
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ...snapshot,
        refreshedAt,
        repositories: snapshot.repositories.map((repository) => ({
          ...repository,
          workflows: repository.workflows.map((workflow) => ({
            ...workflow,
            // The snapshot fixture is parsed JSON; a workflow with no run carries null.
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
            lastRun: workflow.lastRun ? { ...workflow.lastRun, updatedAt: refreshedAt } : null,
          })),
        })),
      }),
    })
  })
  await page.addInitScript(() => {
    localStorage.setItem('ci:theme', 'light')
  })
  await page.goto('/')
  if (holdResponse) {
    await expect(page.getByText('Loading dashboard…')).toBeVisible()
    await paintedFrames(page)
    release()
  }
  await expect(
    page.getByRole('button', { name: 'fixportal-ci-frontend', exact: true }),
  ).toBeVisible()
}

async function paintedFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            resolve()
          }),
        )
      }),
  )
}

async function installClsObserver(page: Page) {
  await page.addInitScript(() => {
    const state = window
    state.__cls = 0
    state.__clsObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
        if (!shift.hadRecentInput) state.__cls += shift.value
      }
    })
    state.__clsObserver.observe({ type: 'layout-shift', buffered: true })
  })
}

test('fits the dashboard within a phone viewport', async ({ page }) => {
  // Windows reserves a 15px vertical scrollbar gutter inside a 390px window.
  await page.setViewportSize({ width: 375, height: 844 })
  await openDashboard(page)
  const documentWidth = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }))
  expect(documentWidth.scroll).toBeLessThanOrEqual(documentWidth.client)
})

test('keeps cold-load CLS within the good threshold', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installClsObserver(page)
  await openDashboard(page, true)
  await paintedFrames(page)
  const cls = await page.evaluate(() => {
    const state = window
    for (const entry of state.__clsObserver.takeRecords()) {
      const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
      if (!shift.hadRecentInput) state.__cls += shift.value
    }
    return state.__cls
  })
  expect(cls).toBeLessThanOrEqual(0.1)
})

test('reserves the first viewport while the dashboard loads', async ({ page }) => {
  let release!: () => void
  const responseReady = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/dashboard/auth', (route) => route.fulfill({ status: 204 }))
  await page.route('**/api/dashboard/snapshot', async (route) => {
    await responseReady
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ...snapshot, refreshedAt: new Date().toISOString() }),
    })
  })
  await page.addInitScript(() => {
    localStorage.setItem('ci:theme', 'light')
  })
  await page.goto('/')
  await expect(page.getByText('Loading dashboard…')).toBeVisible()
  const loadingHeight = await page
    .locator('main')
    .evaluate((element) => element.getBoundingClientRect().height)
  release()
  await expect(
    page.getByRole('button', { name: 'fixportal-ci-frontend', exact: true }),
  ).toBeVisible()
  expect(loadingHeight).toBeGreaterThanOrEqual(720)
})

test('preserves the desktop dashboard', async ({ page }) => {
  const now = new Date('2026-07-16T10:00:00Z')
  await page.clock.install({ time: now })
  await openDashboard(page, false, now.toISOString())
  await expect(page.getByTitle('CodeRabbit: clean')).toBeVisible()
  await expect(page.getByTitle('Gitar: clean')).toBeVisible()
  await expect(page.getByTitle('Ready to merge')).toBeVisible()
  await expect(page).toHaveScreenshot('dashboard-desktop.png', {
    animations: 'disabled',
    maxDiffPixelRatio: 0.017,
  })
})

for (const width of [390, 1280, 1920]) {
  test(`aligns the sign-in strip with the board's right edge at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.route('**/api/dashboard/auth', (route) =>
      route.fulfill({
        json: {
          tenantId: '00000000-0000-0000-0000-000000000000',
          clientId: '00000000-0000-0000-0000-000000000000',
          scope: 'api://00000000-0000-0000-0000-000000000000/access_as_user',
        },
      }),
    )
    await page.route('**/api/dashboard/snapshot', (route) =>
      route.fulfill({ json: { ...snapshot, refreshedAt: new Date().toISOString() } }),
    )
    await page.goto('/')
    const signIn = page.getByRole('button', { name: 'Sign in' })
    await expect(signIn).toBeVisible()
    const right = (locator: Locator) =>
      locator.evaluate((element) => element.getBoundingClientRect().right)
    const stripRight = await right(signIn)
    const boardRight = await right(page.getByLabel('Select theme'))
    console.log(`width ${width}: strip right ${stripRight}, board right ${boardRight}`)
    expect(Math.abs(stripRight - boardRight)).toBeLessThanOrEqual(1)
  })
}
