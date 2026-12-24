import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gatherJiraContext, resolveConfig } from '../scripts/lib/jira-context.mjs'

const BASE = 'https://535media.atlassian.net'
const PAGE_ID = '369229825'
const PAGE_URL = `${BASE}/wiki/spaces/DF/pages/${PAGE_ID}/Spec`

const config = resolveConfig({ ATLASSIAN_EMAIL: 'bot@example.com', ATLASSIAN_API_TOKEN: 'token' })

const paragraph = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

const issue = {
  key: 'DFUSION-1',
  fields: { summary: 'Accounts', description: paragraph(`Spec: ${PAGE_URL}`), issuetype: { name: 'Task' } },
}

function fakeAtlassian(t, routes) {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, searchParams } = new URL(url)
    const route = routes[pathname]
    if (!route) return { ok: false, status: 410, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => route(searchParams) }
  })
}

test('Confluence page linked from the Jira task is embedded via the v2 API', async (t) => {
  fakeAtlassian(t, {
    '/rest/api/3/issue/DFUSION-1': () => issue,
    [`/wiki/api/v2/pages/${PAGE_ID}`]: (params) => ({
      id: PAGE_ID,
      title: 'Spec Iteration 2',
      body: params.get('body-format') === 'view' ? { view: { value: '<p>Members switch accounts.</p>' } } : {},
      _links: { base: `${BASE}/wiki`, webui: `/spaces/DF/pages/${PAGE_ID}/Spec` },
    }),
  })
  const logs = []

  const markdown = await gatherJiraContext({ issueKey: 'DFUSION-1', config, log: (line) => logs.push(line) })

  assert.deepEqual(logs, [])
  assert.match(markdown, /### Task DFUSION-1: Accounts/)
  assert.match(markdown, /### Spec \(Confluence\): Spec Iteration 2/)
  assert.ok(markdown.includes(`<${PAGE_URL}>`))
  assert.match(markdown, /Members switch accounts\./)
})

test('Jira task stays in the context when its Confluence page cannot be fetched', async (t) => {
  fakeAtlassian(t, { '/rest/api/3/issue/DFUSION-1': () => issue })
  const logs = []

  const markdown = await gatherJiraContext({ issueKey: 'DFUSION-1', config, log: (line) => logs.push(line) })

  assert.match(markdown ?? '', /### Task DFUSION-1: Accounts/)
  assert.equal(logs.length, 1)
  assert.match(logs[0], new RegExp(`failed to fetch page ${PAGE_ID}: .*HTTP 410`))
})

const specOfLength = (length) => ({
  '/rest/api/3/issue/DFUSION-1': () => issue,
  [`/wiki/api/v2/pages/${PAGE_ID}`]: () => ({
    title: 'Spec',
    body: { view: { value: `<p>${'x'.repeat(length - 'LAST'.length)}LAST</p>` } },
  }),
})

test('a 100000-character spec reaches the reviewer whole', async (t) => {
  fakeAtlassian(t, specOfLength(100000))
  const logs = []

  const markdown = await gatherJiraContext({ issueKey: 'DFUSION-1', config, log: (line) => logs.push(line) })

  assert.ok(markdown.includes('xLAST'))
  assert.doesNotMatch(markdown, /\[truncated/)
  assert.deepEqual(logs, [])
})

test('a spec over the page limit is cut and the log says by how much', async (t) => {
  fakeAtlassian(t, specOfLength(100001))
  const logs = []

  const markdown = await gatherJiraContext({ issueKey: 'DFUSION-1', config, log: (line) => logs.push(line) })

  assert.match(markdown, /\[truncated, 1 more chars\]/)
  assert.deepEqual(logs, [`[confluence] page ${PAGE_ID} cut to 100000 of 100001 chars`])
})
