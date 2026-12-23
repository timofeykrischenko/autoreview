import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeStandards, gatherClaudeStandardsContext } from '../scripts/lib/jira-context.mjs'
import { gatherGoogleSpecs } from '../scripts/lib/google-docs.mjs'

const RULES_ID = '1qVM6VEe5Pfycpn1v4wnokbNd7lPA_1rlV_T5WfiYDqk'
const SA_KEY = JSON.stringify({
  type: 'authorized_user',
  client_id: 'client',
  client_secret: 'secret',
  refresh_token: 'refresh',
})

const json = (body) => ({ ok: true, json: async () => body, text: async () => JSON.stringify(body) })
const text = (body) => ({ ok: true, json: async () => JSON.parse(body), text: async () => body })

function fakeGoogle(docs) {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'token' })
    const match = url.match(/\/files\/([^/?]+)(\/export)?/)
    const doc = docs[decodeURIComponent(match[1])]
    if (!doc) return { ok: false, status: 404, json: async () => ({}), text: async () => 'not found' }
    if (!match[2]) return json({ name: doc.title })
    return url.includes(encodeURIComponent('text/html')) ? text(doc.html ?? '') : text(doc.text)
  }
  return { fetchImpl, calls }
}

const files = (map) => async (path) => {
  if (path in map) return map[path]
  throw new Error(`ENOENT: ${path}`)
}

test('Google Doc linked from CLAUDE.md is embedded into the standards', async () => {
  const { fetchImpl } = fakeGoogle({
    [RULES_ID]: { title: '[ENG] Halo Development Rules', text: 'Rule 1: no second source of truth.' },
  })

  const result = await gatherClaudeStandardsContext({
    readFile: files({
      'CLAUDE.md': `# Project\n\nStrictly follow: https://docs.google.com/document/d/${RULES_ID}/edit?tab=t.0\n`,
    }),
    saKey: SA_KEY,
    fetchImpl,
  })

  assert.match(result.markdown, /### Standard \(Google Doc\): \[ENG\] Halo Development Rules/)
  assert.match(result.markdown, /Rule 1: no second source of truth\./)
  assert.deepEqual(result.googleDocs, [{ id: RULES_ID, title: '[ENG] Halo Development Rules' }])
})

test('Google Doc linked from CONTRIBUTING.md is embedded too, once per document', async () => {
  const { fetchImpl, calls } = fakeGoogle({ [RULES_ID]: { title: 'Rules', text: 'body' } })

  const link = `https://docs.google.com/document/d/${RULES_ID}`
  const result = await gatherClaudeStandardsContext({
    readFile: files({ 'CLAUDE.md': `see ${link}`, 'CONTRIBUTING.md': `also ${link}/edit` }),
    saKey: SA_KEY,
    fetchImpl,
  })

  assert.equal(result.googleDocs.length, 1)
  assert.equal(calls.filter((url) => url.includes(`${RULES_ID}/export?mimeType=text%2Fplain`)).length, 1)
})

test('without GOOGLE_SA_KEY the link is not fetched and the log says why', async () => {
  const { fetchImpl, calls } = fakeGoogle({})
  const logs = []

  const result = await gatherClaudeStandardsContext({
    readFile: files({ 'CLAUDE.md': `https://docs.google.com/document/d/${RULES_ID}` }),
    saKey: '',
    fetchImpl,
    log: (message) => logs.push(message),
  })

  assert.deepEqual(result.googleDocs, [])
  assert.equal(calls.length, 0)
  assert.ok(logs.some((line) => line.includes('GOOGLE_SA_KEY not set')), logs.join('\n'))
})

test('a failed Google fetch keeps CLAUDE.md in the standards and is logged', async () => {
  const { fetchImpl } = fakeGoogle({})
  const logs = []

  const result = await gatherClaudeStandardsContext({
    readFile: files({ 'CLAUDE.md': `Rules: https://docs.google.com/document/d/${RULES_ID}` }),
    saKey: SA_KEY,
    fetchImpl,
    log: (message) => logs.push(message),
  })

  assert.match(result.markdown, /Rules: https:\/\/docs\.google\.com/)
  assert.deepEqual(result.googleDocs, [])
  assert.ok(logs.some((line) => line.includes(`failed to fetch document ${RULES_ID}`)), logs.join('\n'))
})

test('standards log line names every Google Doc that made it into the prompt', () => {
  const line = describeStandards({
    fetchedPageIds: ['123'],
    googleDocs: [{ id: RULES_ID, title: '[ENG] Halo Development Rules' }],
  })

  assert.equal(
    line,
    '[auto-review] standards: CLAUDE.md + 1 Confluence page(s) + 1 Google Doc(s): "[ENG] Halo Development Rules"'
  )
})

test('standards log line without Google Docs says zero', () => {
  assert.equal(
    describeStandards({ fetchedPageIds: [], googleDocs: [] }),
    '[auto-review] standards: CLAUDE.md + 0 Confluence page(s) + 0 Google Doc(s)'
  )
})

const RU_RULES_ID = '1WVp2EzD90oWSd4hTMlpC7gUlHY_ePTJuD8faS_87RkU'

test('CLAUDE_RU.md is embedded next to CLAUDE.md and its Google Doc is fetched', async () => {
  const { fetchImpl } = fakeGoogle({
    [RULES_ID]: { title: '[ENG] Halo Development Rules', text: 'Rule 1.' },
    [RU_RULES_ID]: { title: '[RU] Правила разработки Halo', text: 'Правило 1.' },
  })

  const result = await gatherClaudeStandardsContext({
    readFile: files({
      'CLAUDE.md': `# Project\n\nRules: https://docs.google.com/document/d/${RULES_ID}/edit\n`,
      'CLAUDE_RU.md': `# Проект\n\nПравила: https://docs.google.com/document/d/${RU_RULES_ID}/edit\n`,
    }),
    saKey: SA_KEY,
    fetchImpl,
  })

  assert.match(result.markdown, /Source: `CLAUDE_RU\.md`/)
  assert.match(result.markdown, /Правила: https:\/\/docs\.google\.com/)
  assert.match(result.markdown, /### Standard \(Google Doc\): \[RU\] Правила разработки Halo/)
  assert.deepEqual(result.files, ['CLAUDE.md', 'CLAUDE_RU.md'])
  assert.deepEqual(
    result.googleDocs.map((doc) => doc.title),
    ['[ENG] Halo Development Rules', '[RU] Правила разработки Halo']
  )
})

test('missing CLAUDE_RU.md is skipped silently', async () => {
  const logs = []
  const result = await gatherClaudeStandardsContext({
    readFile: files({ 'CLAUDE.md': '# Project' }),
    saKey: '',
    log: (message) => logs.push(message),
  })

  assert.deepEqual(result.files, ['CLAUDE.md'])
  assert.doesNotMatch(result.markdown, /CLAUDE_RU/)
  assert.deepEqual(logs, [])
})

test('standards log line lists every repo file that made it into the prompt', () => {
  assert.equal(
    describeStandards({ files: ['CLAUDE.md', 'CLAUDE_RU.md'], fetchedPageIds: [], googleDocs: [] }),
    '[auto-review] standards: CLAUDE.md + CLAUDE_RU.md + 0 Confluence page(s) + 0 Google Doc(s)'
  )
})

const NESTED_A = '1NestedAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const NESTED_B = '1NestedBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
const wrapped = (id) =>
  `<a href="https://www.google.com/url?q=https://docs.google.com/document/d/${id}/edit?tab%3Dt.0&amp;sa=D&amp;ust=1">link</a>`

test('Google Docs linked from inside a rules doc are followed on every level', async () => {
  const { fetchImpl } = fakeGoogle({
    [RULES_ID]: { title: 'Rules', text: 'Rules body', html: `<p>See ${wrapped(NESTED_A)}</p>` },
    [NESTED_A]: { title: 'Flow prototype', text: 'Flow body', html: `<p>${wrapped(NESTED_B)}</p>` },
    [NESTED_B]: { title: 'Checklist', text: 'Checklist body', html: '<p>no links</p>' },
  })

  const result = await gatherClaudeStandardsContext({
    readFile: files({ 'CLAUDE.md': `https://docs.google.com/document/d/${RULES_ID}` }),
    saKey: SA_KEY,
    fetchImpl,
  })

  assert.deepEqual(
    result.googleDocs.map((doc) => doc.title),
    ['Rules', 'Flow prototype', 'Checklist']
  )
  assert.match(result.markdown, /### Standard \(Google Doc\): Checklist\n<https:\/\/docs\.google\.com\/document\/d\/1NestedB/)
  assert.match(result.markdown, /Checklist body/)
})

test('docs that link to each other are fetched once', async () => {
  const { fetchImpl, calls } = fakeGoogle({
    [RULES_ID]: { title: 'Rules', text: 'r', html: wrapped(NESTED_A) },
    [NESTED_A]: { title: 'Back', text: 'b', html: `${wrapped(RULES_ID)} ${wrapped(NESTED_A)}` },
  })

  const result = await gatherClaudeStandardsContext({
    readFile: files({ 'CLAUDE.md': `https://docs.google.com/document/d/${RULES_ID}` }),
    saKey: SA_KEY,
    fetchImpl,
  })

  assert.deepEqual(result.googleDocs.map((doc) => doc.title), ['Rules', 'Back'])
  assert.equal(calls.filter((url) => url.includes('mimeType=text%2Fplain')).length, 2)
})

test('following links stops at the document cap and says so in the log', async () => {
  const chain = Array.from({ length: 25 }, (_, i) => `1Chain${String(i).padStart(38, '0')}`)
  const docs = Object.fromEntries(
    chain.map((id, i) => [id, { title: `Doc ${i}`, text: `t${i}`, html: chain[i + 1] ? wrapped(chain[i + 1]) : '' }])
  )
  const { fetchImpl } = fakeGoogle(docs)
  const logs = []

  const result = await gatherClaudeStandardsContext({
    readFile: files({ 'CLAUDE.md': `https://docs.google.com/document/d/${chain[0]}` }),
    saKey: SA_KEY,
    fetchImpl,
    log: (message) => logs.push(message),
  })

  assert.equal(result.googleDocs.length, 20)
  assert.ok(logs.some((line) => line.includes('capped at 20')), logs.join('\n'))
})

test('task-context Google Docs are not followed into their links', async () => {
  const { fetchImpl, calls } = fakeGoogle({
    [RULES_ID]: { title: 'Spec', text: 'spec', html: wrapped(NESTED_A) },
    [NESTED_A]: { title: 'Nested', text: 'nested', html: '' },
  })

  const specs = await gatherGoogleSpecs({
    descriptions: [`https://docs.google.com/document/d/${RULES_ID}`],
    saKey: SA_KEY,
    fetchImpl,
  })

  assert.deepEqual(specs.map((spec) => spec.title), ['Spec'])
  assert.equal(calls.filter((url) => url.includes('text%2Fhtml')).length, 0)
})
