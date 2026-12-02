import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { parse } from 'yaml'
import {
  boundedRun,
  ensureCompatibility,
  mutateArgs,
  ownedDirectory,
  readObserverEvents,
} from './assert-stryker-compat.mjs'

const runnerPath = 'node_modules/@stryker-mutator/vitest-runner'
// boundedRun spawns process groups and the canary only runs on Linux CI; a symlink needs a privilege Windows withholds.
const linuxOnly = { skip: process.platform === 'linux' ? false : 'requires Linux' }
const symlinks = {
  skip: process.platform === 'win32' ? 'symlink creation needs privilege on Windows' : false,
}
const packages = {
  'node_modules/@stryker-mutator/core': '10.1.1',
  [runnerPath]: '10.1.1',
  'node_modules/vitest': '5.1.1',
}
const owned = []
afterEach(() => {
  for (const root of owned.splice(0)) {
    assert.ok(path.basename(root).startsWith('owned-stryker-guard-'))
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()))
    console.log(`Removing current-test fixture: ${root}`)
    fs.rmSync(root, { recursive: true })
  }
})
function fixture() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'owned-stryker-guard-'))
  owned.push(root)
  for (const [relative, version] of Object.entries(packages)) {
    const dir = path.join(root, relative)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }))
  }
  // runMutation spawns the child with the workspace as its cwd.
  fs.mkdirSync(path.join(root, 'packages/ci-frontend'), { recursive: true })
  return { root }
}
describe('guarded installed runner compatibility', () => {
  it('accepts the exact supported versions', () => {
    const { root } = fixture()
    assert.doesNotThrow(() => ensureCompatibility(root))
  })
  for (const [relative, version] of [
    ['node_modules/vitest', '99.0.0'],
    [runnerPath, '10.0.0'],
  ])
    it('rejects unsupported ' + relative + ' ' + version, () => {
      const { root } = fixture()
      fs.writeFileSync(path.join(root, relative, 'package.json'), JSON.stringify({ version }))
      assert.throws(() => ensureCompatibility(root), /Unsupported/)
    })
  it('rejects a shadow Vitest resolved by the actual runner', () => {
    const { root } = fixture()
    const shadow = path.join(root, runnerPath, 'node_modules/vitest')
    fs.mkdirSync(shadow, { recursive: true })
    fs.writeFileSync(path.join(shadow, 'package.json'), '{"version":"5.1.1"}')
    assert.throws(() => ensureCompatibility(root), /Unexpected runner-local Vitest resolution/)
  })
  for (const parent of ['.mutation-canary-tmp', 'reports'])
    it('rejects escaping output parent ' + parent, symlinks, () => {
      const { root } = fixture()
      const outside = fs.mkdtempSync(
        path.join(fs.realpathSync(os.tmpdir()), 'owned-stryker-guard-'),
      )
      owned.push(outside)
      fs.symlinkSync(outside, path.join(root, parent), 'dir')
      assert.throws(() => ownedDirectory(root, parent + '/child'), /Path escapes project/)
      assert.deepEqual(fs.readdirSync(outside), [])
    })
})
it('requires the unconditional real canary and protected mutation entrypoint', () => {
  const ci = parse(fs.readFileSync('.github/workflows/ci.yml', 'utf8'))
  const job = ci.jobs.build
  const steps = job.steps
  const install = steps.findIndex((step) => step.run?.trim() === 'npm ci --ignore-scripts')
  assert.ok(install >= 0)
  const canaries = steps.filter(
    (step) => step.run === 'node scripts/assert-stryker-compat.mjs --canary',
  )
  assert.equal(canaries.length, 1)
  assert.ok(steps.indexOf(canaries[0]) > install)
  assert.equal(canaries[0].if, undefined)
  assert.equal(canaries[0]['continue-on-error'], undefined)
  assert.equal(job.if, undefined)
  assert.equal(job['continue-on-error'], undefined)
  assert.ok(ci.jobs['ci-gate'].needs.includes('build'))
  const manifest = JSON.parse(fs.readFileSync('packages/ci-frontend/package.json', 'utf8'))
  assert.equal(
    manifest.scripts['test:mutation'],
    'node ../../scripts/assert-stryker-compat.mjs --run',
  )
  const workflow = parse(fs.readFileSync('.github/workflows/mutation.yml', 'utf8'))
  const mutation = workflow.jobs['stryker-ci-frontend']
  assert.equal(mutation['timeout-minutes'], 30)
  assert.equal(workflow.concurrency['cancel-in-progress'], true)
  // The lane is sharded so each leg fits the 30-minute house cap; the shards must together
  // cover every file the config mutates, so a dropped glob or a new src directory fails here.
  const scopes = mutation.strategy.matrix.include.flatMap((shard) => shard.scope.split(','))
  const config = JSON.parse(fs.readFileSync('packages/ci-frontend/stryker.conf.json', 'utf8'))
  const cwd = 'packages/ci-frontend'
  const exclusions = config.mutate.filter((g) => g.startsWith('!')).map((g) => g.slice(1))
  const mutated = config.mutate
    .filter((g) => !g.startsWith('!'))
    .flatMap((g) => fs.globSync(g, { cwd }))
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => !exclusions.some((g) => path.posix.matchesGlob(file, g)))
  assert.ok(mutated.length > 0, 'the config selects no files to mutate')
  const uncovered = mutated.filter((file) => !scopes.some((g) => path.posix.matchesGlob(file, g)))
  assert.deepEqual(uncovered, [], `files no mutation shard covers: ${uncovered.join(', ')}`)
  assert.equal(mutation.strategy['fail-fast'], false)
  assert.ok(
    mutation.steps.some(
      (step) =>
        step.run === 'npm run test:mutation -w @fix-portal/ci-frontend' &&
        step.if === undefined &&
        step['continue-on-error'] === undefined,
    ),
  )
})

describe('mutation shard scope', () => {
  it('adds nothing without a scope', () => {
    assert.deepEqual(mutateArgs('.', undefined), [])
  })
  it('keeps the config exclusions beside the shard globs', () => {
    const args = mutateArgs('.', 'src/api/**/*.ts,src/lib/**/*.ts')
    assert.equal(args[0], '--mutate')
    const globs = args[1].split(',')
    assert.deepEqual(globs.slice(0, 2), ['src/api/**/*.ts', 'src/lib/**/*.ts'])
    assert.ok(globs.includes('!src/**/*.test.ts'))
    assert.ok(
      globs.every((g) => g.startsWith('!') || g.startsWith('src/api/') || g.startsWith('src/lib/')),
    )
  })
})

for (const [label, body, expected] of [
  ['zero', 'process.exitCode = 0', 0],
  ['nonzero', 'process.exitCode = 7', 7],
  ['signal', "process.kill(process.pid, 'SIGTERM')", 1],
]) {
  it(`propagates actual full-run ${label} child exit`, linuxOnly, async () => {
    const { root } = fixture()
    const cli = path.join(root, 'owned-cli.mjs')
    const driver = path.join(root, 'owned-driver.mjs')
    fs.writeFileSync(cli, body)
    const production = pathToFileURL(path.resolve('scripts/assert-stryker-compat.mjs')).href
    fs.writeFileSync(
      driver,
      `import { runMutation } from ${JSON.stringify(production)};
process.exitCode = await runMutation(${JSON.stringify(root)}, ${JSON.stringify(cli)});
`,
    )
    const result = await boundedRun([driver], process.cwd(), process.env, 5_000)
    assert.equal(result.code, expected, result.output.toString('utf8'))
  })
}

for (const [label, content] of [
  ['missing', null],
  ['empty', ''],
  ['blank', ' \n\n'],
]) {
  it(`diagnoses ${label} observer events explicitly`, () => {
    const { root } = fixture()
    const sink = path.join(root, 'events.jsonl')
    if (content !== null) fs.writeFileSync(sink, content)
    assert.throws(() => readObserverEvents(sink, root), /Canary observer wrote no events; inspect/)
  })
}
it('ignores blank lines between actual observer events', () => {
  const { root } = fixture()
  const sink = path.join(root, 'events.jsonl')
  fs.writeFileSync(sink, '\n {"state":"fail"}\n \n{"state":"pass"}\n')
  assert.deepEqual(readObserverEvents(sink, root), [{ state: 'fail' }, { state: 'pass' }])
})
it(
  'signals an over-cap child group once and preserves its first failure and cause',
  linuxOnly,
  async () => {
    const { root } = fixture()
    const cli = path.join(root, 'owned-cli.mjs')
    const driver = path.join(root, 'owned-driver.mjs')
    fs.writeFileSync(
      cli,
      "process.stdout.write('x'.repeat(65536)); setInterval(() => process.stdout.write('x'.repeat(65536)), 1)",
    )
    const production = pathToFileURL(path.resolve('scripts/assert-stryker-compat.mjs')).href
    fs.writeFileSync(
      driver,
      `import assert from 'node:assert/strict';
import { boundedRun } from ${JSON.stringify(production)};
const original = process.kill;
let calls = 0;
const denied = Object.assign(new Error('owned injected kill error'), { code: 'EPERM' });
process.kill = (pid, signal) => {
  calls++;
  original(pid, signal);
  throw denied;
};
try {
  await assert.rejects(boundedRun([${JSON.stringify(cli)}], ${JSON.stringify(root)}, process.env, 1000, 1), error => {
    assert.equal(error.message, 'Canary output cap exceeded');
    assert.equal(error.cause, denied);
    return true;
  });
  assert.equal(calls, 1, 'owned group must be signalled once');
} finally { process.kill = original; }
`,
    )
    const result = await boundedRun([driver], process.cwd(), process.env, 5000)
    assert.equal(result.code, 0, result.output.toString('utf8'))
  },
)
