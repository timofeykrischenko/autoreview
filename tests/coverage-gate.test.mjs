import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../scripts/coverage-gate.mjs', import.meta.url))
const MARKER = '<!-- coverage-gate v1 -->'

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const dir = process.env.FAKE_DIR
const args = process.argv.slice(2)
if (process.env.FAKE_GH_FAIL) {
  process.stderr.write('HTTP 403: Resource not accessible by integration')
  process.exit(1)
}
const comments = JSON.parse(fs.readFileSync(dir + '/comments.json', 'utf8'))
if (args.includes('--method')) {
  const body = JSON.parse(fs.readFileSync(0, 'utf8')).body
  const method = args[args.indexOf('--method') + 1]
  fs.appendFileSync(dir + '/writes.jsonl', JSON.stringify({ method, path: args[1], body }) + '\\n')
  process.exit(0)
}
const jq = args[args.indexOf('--jq') + 1]
const marker = jq.match(/startswith\\("(.*)"\\)/)[1]
const found = comments.find((comment) => comment.body.startsWith(marker))
process.stdout.write(found ? JSON.stringify(found) : 'null')
`

const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
}

const ALL_HIT = { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 }
const LINE_4_MISSED = { ...ALL_HIT, 4: 0 }

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout
}

function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

function lcov(root, path, file, hits) {
  const lines = Object.entries(hits).map(([line, count]) => `DA:${line},${count}`)
  write(root, path, ['TN:', `SF:${file}`, ...lines, 'end_of_record', ''].join('\n'))
}

function setup({ prefix = '', comments = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'coverage-gate-test-'))
  const work = join(dir, 'work')
  const origin = join(dir, 'origin.git')
  const source = join(prefix, 'src/a.js')
  mkdirSync(work)
  git(work, 'init', '-q', '-b', 'main')
  write(work, source, 'one\ntwo\nthree\n')
  git(work, 'add', '.')
  git(work, 'commit', '-q', '-m', 'base')
  git(dir, 'clone', '-q', '--bare', work, origin)
  git(work, 'remote', 'add', 'origin', origin)
  git(work, 'checkout', '-q', '-b', 'feature')
  write(work, source, 'one\ntwo changed\nthree\nfour\nfive\n')
  git(work, 'add', '.')
  git(work, 'commit', '-q', '-m', 'change')
  git(work, 'push', '-q', 'origin', 'feature')
  writeFileSync(join(dir, 'gh'), FAKE_GH)
  chmodSync(join(dir, 'gh'), 0o755)
  writeFileSync(join(dir, 'comments.json'), JSON.stringify(comments))
  return { dir, work, origin }
}

function run({ dir, work }, env = {}) {
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd: work,
    encoding: 'utf8',
    env: {
      ...GIT_ENV,
      PATH: `${dir}:${process.env.PATH}`,
      HOME: dir,
      FAKE_DIR: dir,
      REPO: 'owner/repo',
      PR_NUMBER: '7',
      HEAD_SHA: 'abc1234def',
      BASE_REF: 'main',
      GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
      GITHUB_OUTPUT: join(dir, 'output.txt'),
      ...env,
    },
  })
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '')
  const writes = read('writes.jsonl').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  return { ...result, writes, summary: read('summary.md'), output: read('output.txt') }
}

test('fails below the threshold and writes the comment', () => {
  const repo = setup()
  try {
    lcov(repo.work, 'coverage/lcov.info', 'src/a.js', LINE_4_MISSED)
    const result = run(repo)
    assert.equal(result.status, 1, result.stderr)
    assert.equal(result.writes.length, 1)
    const [comment] = result.writes
    assert.equal(comment.method, 'POST')
    assert.equal(comment.path, 'repos/owner/repo/issues/7/comments')
    assert.ok(comment.body.startsWith(`${MARKER}\n## 🧪 Coverage — \`abc1234\`\n`))
    assert.match(comment.body, /Changed lines \(vs `main`\): ❌ \*\*66\.6%\*\* \(2 of 3\), threshold 80%/)
    assert.match(comment.body, /Whole project \(lines\): \*\*80%\*\* \(4 of 5\), informational/)
    assert.match(comment.body, /\| `src\/a\.js` \| 2 of 3 \| 4 \|/)
    assert.equal(result.summary, comment.body)
    assert.equal(result.output, 'patch=66.6\ntotal=80\npassed=false\n')
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('passes at the threshold and updates the comment it already wrote', () => {
  const repo = setup({ comments: [{ id: 11, body: `${MARKER}\nold` }] })
  try {
    lcov(repo.work, 'coverage/lcov.info', 'src/a.js', ALL_HIT)
    const result = run(repo)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.writes.length, 1)
    assert.equal(result.writes[0].method, 'PATCH')
    assert.equal(result.writes[0].path, 'repos/owner/repo/issues/comments/11')
    assert.match(result.writes[0].body, /✅ \*\*100%\*\* \(3 of 3\), threshold 80%/)
    assert.equal(result.output, 'patch=100\ntotal=100\npassed=true\n')
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('takes the threshold from the environment', () => {
  const repo = setup()
  try {
    lcov(repo.work, 'coverage/lcov.info', 'src/a.js', LINE_4_MISSED)
    const result = run(repo, { COVERAGE_THRESHOLD: '60' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.writes[0].body, /✅ \*\*66\.6%\*\* \(2 of 3\), threshold 60%/)
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('outside a pull request reports the whole project and gates nothing', () => {
  const repo = setup()
  try {
    lcov(repo.work, 'coverage/lcov.info', 'src/a.js', LINE_4_MISSED)
    const result = run(repo, { PR_NUMBER: '', BASE_REF: '' })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.writes, [])
    assert.match(result.summary, /Whole project \(lines\): \*\*80%\*\* \(4 of 5\), informational/)
    assert.doesNotMatch(result.summary, /Changed lines/)
    assert.equal(result.output, 'patch=\ntotal=80\npassed=true\n')
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('maps a package report onto the repository path', () => {
  const repo = setup({ prefix: 'pkg' })
  try {
    lcov(repo.work, 'pkg/coverage/lcov.info', 'src/a.js', LINE_4_MISSED)
    const result = run(repo, { LCOV_FILES: 'pkg/coverage/lcov.info' })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.writes[0].body, /\| `pkg\/src\/a\.js` \| 2 of 3 \| 4 \|/)
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('reads several reports and keeps the best hit of a line', () => {
  const repo = setup()
  try {
    lcov(repo.work, 'coverage/lcov.info', 'src/a.js', LINE_4_MISSED)
    lcov(repo.work, 'other/lcov.info', 'src/a.js', { 4: 1 })
    const result = run(repo, { LCOV_FILES: 'coverage/lcov.info\nother/lcov.info' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.writes[0].body, /✅ \*\*100%\*\* \(3 of 3\)/)
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('works in a shallow checkout', () => {
  const repo = setup()
  try {
    const shallow = join(repo.dir, 'shallow')
    git(repo.dir, 'clone', '-q', '--depth=1', '--branch', 'feature', `file://${repo.origin}`, shallow)
    lcov(shallow, 'coverage/lcov.info', 'src/a.js', LINE_4_MISSED)
    const result = run({ dir: repo.dir, work: shallow })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.writes[0].body, /❌ \*\*66\.6%\*\* \(2 of 3\), threshold 80%/)
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('stops when a report is missing', () => {
  const repo = setup()
  try {
    const result = run(repo, { LCOV_FILES: 'coverage/missing.info' })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /coverage\/missing\.info/)
    assert.deepEqual(result.writes, [])
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('keeps the gate result when the comment cannot be written', () => {
  const repo = setup()
  try {
    lcov(repo.work, 'coverage/lcov.info', 'src/a.js', ALL_HIT)
    const result = run(repo, { FAKE_GH_FAIL: '1' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /::warning::/)
    assert.match(result.summary, /✅ \*\*100%\*\* \(3 of 3\)/)
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

test('leaves the pull request alone when the comment is switched off', () => {
  const repo = setup()
  try {
    lcov(repo.work, 'coverage/lcov.info', 'src/a.js', LINE_4_MISSED)
    const result = run(repo, { COVERAGE_COMMENT: 'false' })
    assert.equal(result.status, 1, result.stderr)
    assert.deepEqual(result.writes, [])
    assert.match(result.summary, /❌ \*\*66\.6%\*\*/)
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})
