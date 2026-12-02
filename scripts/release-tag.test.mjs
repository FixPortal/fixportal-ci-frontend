import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { assertReleaseTag } from './release-tag.mjs'

test('accepts a tag matching the package version', () => {
  assert.doesNotThrow(() => assertReleaseTag('v2.6.1', '2.6.1'))
})

for (const [tag, received] of [
  ['v2.6.0', 'v2.6.0'],
  ['2.6.1', '2.6.1'],
  ['v2.6.1-beta', 'v2.6.1-beta'],
  ['', '<empty>'],
]) {
  test(`rejects release tag ${received}`, () => {
    assert.throws(
      () => assertReleaseTag(tag, '2.6.1'),
      new Error(`Release tag mismatch: expected v2.6.1, received ${received}`),
    )
  })
}

const { version } = JSON.parse(
  await readFile(new URL('../packages/ci-frontend/package.json', import.meta.url), 'utf8'),
)

function runCli(refName) {
  const env = { ...process.env }
  delete env.GITHUB_REF_NAME
  if (refName !== undefined) env.GITHUB_REF_NAME = refName
  return spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./release-tag.mjs', import.meta.url))],
    {
      env,
      encoding: 'utf8',
    },
  )
}

test('the CLI exits 0 when GITHUB_REF_NAME matches the package version', () => {
  assert.equal(runCli(`v${version}`).status, 0)
})

for (const [label, ref] of [
  ['a different tag', 'v0.0.0-not-this'],
  ['an unset GITHUB_REF_NAME', undefined],
]) {
  test(`the CLI exits non-zero for ${label}`, () => {
    const result = runCli(ref)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Release tag mismatch: expected v/)
  })
}
