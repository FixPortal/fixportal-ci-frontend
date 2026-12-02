import { expect, test } from 'vitest'
import { parseDashboardSnapshot } from './parseDashboardSnapshot'
import { nullableWireContract } from './types.contract'

test('the nullable wire contract literal is accepted by the runtime parser unchanged', () => {
  expect(parseDashboardSnapshot(nullableWireContract)).toBe(nullableWireContract)
})

test('the literal really exercises the nullable and optional keys it documents', () => {
  const repository = nullableWireContract.repositories[0]!
  expect(repository.metrics).toBeNull()
  expect(repository.deploys).toBeNull()
  expect(repository.packages).toBeNull()
  expect(repository.lastMergedPr).toBeNull()
  expect(repository.workflows[0]!.lastRun.repository).toBeNull()
  expect(nullableWireContract.ciTrend).toBeNull()
})
