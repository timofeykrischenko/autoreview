import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES } from '../scripts/lib/review-comment.mjs'

const SCRIPT = fileURLToPath(new URL('../scripts/auto-review.mjs', import.meta.url))

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const dir = process.env.FAKE_DIR
const args = process.argv.slice(2)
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

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs')
const prompt = fs.readFileSync(0, 'utf8')
const dir = process.env.FAKE_DIR
fs.appendFileSync(dir + '/claude-calls.log', prompt.slice(0, 80).replace(/\\n/g, ' ') + '\\n')
if (prompt.startsWith('Write only the summary')) {
  process.stdout.write(prompt.includes('in English') ? 'Medium #1 still open (en)' : 'Medium #1 still open (ru)')
} else {
  process.stdout.write('<!-- lang:ru -->\\nКоммит ничего не поменял.\\n<!-- lang:en -->\\nCommit changed nothing.\\n')
}
`

function setup(comments) {
  const dir = mkdtempSync(join(tmpdir(), 'auto-review-test-'))
  writeFileSync(join(dir, 'gh'), FAKE_GH)
  writeFileSync(join(dir, 'claude'), FAKE_CLAUDE)
  chmodSync(join(dir, 'gh'), 0o755)
  chmodSync(join(dir, 'claude'), 0o755)
  writeFileSync(join(dir, 'comments.json'), JSON.stringify(comments))
  return dir
}

function run(dir) {
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      HOME: dir,
      FAKE_DIR: dir,
      PR_NUMBER: '100',
      REPO: 'Halo-OS/haloai-agents-ai',
      HEAD_SHA: 'eb7cb040ebcf32d46058c18ecfb916bb22c138c5',
      HEAD_REF: 'HAL-280',
      BASE_REF: 'master',
      PR_TITLE: 'HAL-280: test',
      REVIEW_LANGUAGES: 'ru,en',
    },
  })
  const writesFile = join(dir, 'writes.jsonl')
  const writes = existsSync(writesFile)
    ? readFileSync(writesFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    : []
  return { result, writes }
}

test('follow-up without part markers still shows a summary above the spoiler, and the new English comment gets one too', (t) => {
  const ruInitial = [
    LANGUAGES.ru.marker,
    LANGUAGES.ru.title,
    '',
    '### Initial review — 2026-12-01T09:45:32Z — `43c0fb3`',
    '',
    '## Medium',
    '',
    '1. finding one',
  ].join('\n')
  const dir = setup([{ id: 7307229489, body: ruInitial }])
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const { result, writes } = run(dir)
  assert.equal(result.status, 0, result.stderr)

  const ru = writes.find((write) => write.body.startsWith(LANGUAGES.ru.marker))
  assert.equal(ru.method, 'PATCH')
  assert.ok(ru.body.includes('### Резюме — `eb7cb04`'), ru.body)
  assert.ok(ru.body.includes('Medium 1 still open (ru)'))
  assert.ok(ru.body.indexOf('### Резюме') < ru.body.indexOf('### Initial review'))
  assert.ok(ru.body.includes('1. finding one'))

  const en = writes.find((write) => write.body.startsWith(LANGUAGES.en.marker))
  assert.equal(en.method, 'POST')
  assert.ok(en.body.includes('### Summary — `eb7cb04`'), en.body)
  assert.ok(en.body.includes('Medium 1 still open (en)'))
  assert.ok(!en.body.includes('### Initial review'))
})

test('initial run rewrites an existing comment instead of posting a duplicate', (t) => {
  const enOld = [LANGUAGES.en.marker, LANGUAGES.en.title, '', 'stale'].join('\n')
  const dir = setup([{ id: 42, body: enOld }])
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(
    join(dir, 'claude'),
    "#!/usr/bin/env node\nprocess.stdout.write('<!-- lang:ru -->\\n1. находка\\n<!-- lang:en -->\\n1. finding\\n')\n"
  )

  const { result, writes } = run(dir)
  assert.equal(result.status, 0, result.stderr)

  const en = writes.filter((write) => write.body.startsWith(LANGUAGES.en.marker))
  assert.equal(en.length, 1)
  assert.equal(en[0].method, 'PATCH')
  assert.ok(en[0].path.endsWith('/comments/42'))
})

test('initial run posts the summary above the initial review in both languages', (t) => {
  const dir = setup([])
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(
    join(dir, 'claude'),
    "#!/usr/bin/env node\nprocess.stdout.write('<!-- lang:ru -->\\n<!-- part:summary -->\\nPR решает задачу наполовину\\n<!-- part:review -->\\n1. находка\\n<!-- lang:en -->\\n<!-- part:summary -->\\nPR implements half of the task\\n<!-- part:review -->\\n1. finding\\n')\n"
  )

  const { result, writes } = run(dir)
  assert.equal(result.status, 0, result.stderr)

  const ru = writes.find((write) => write.body.startsWith(LANGUAGES.ru.marker))
  assert.ok(ru.body.indexOf('### Резюме') < ru.body.indexOf('### Initial review'), ru.body)
  assert.ok(ru.body.includes('PR решает задачу наполовину'))
  assert.ok(ru.body.includes('1. находка'))
  assert.ok(!ru.body.includes('part:'), 'part markers are not published')

  const en = writes.find((write) => write.body.startsWith(LANGUAGES.en.marker))
  assert.ok(en.body.indexOf('### Summary') < en.body.indexOf('### Initial review'), en.body)
  assert.ok(en.body.includes('PR implements half of the task'))
})
