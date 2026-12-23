import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeStandards, gatherClaudeStandardsContext } from '../scripts/lib/jira-context.mjs'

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
    return match[2] ? text(doc.text) : json({ name: doc.title })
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
  assert.equal(calls.filter((url) => url.includes('/export')).length, 1)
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
