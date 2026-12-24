import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GITHUB_COMMENT_MAX } from '../scripts/lib/gh-comment.mjs'
import { LANGUAGES, renderInitial, renderUpdate, splitInitial, splitTagged, splitUpdate } from '../scripts/lib/review-comment.mjs'

const ru = LANGUAGES.ru

const previousBody = [
  ru.marker,
  ru.title,
  '',
  '### Initial review — 2026-12-01T09:45:32Z — `43c0fb3`',
  '',
  '## Medium',
  '',
  '1. finding one',
].join('\n')

test('splitTagged accepts spaces around the colon', () => {
  const parts = splitTagged('<!-- part : summary -->\nopen: #1\n<!--part:update-->\nnothing new', 'part')
  assert.equal(parts.get('summary'), 'open: #1')
  assert.equal(parts.get('update'), 'nothing new')
})

test('splitUpdate returns summary and update from part markers', () => {
  const result = splitUpdate('<!-- part:summary -->\nopen: #1\n<!-- part:update -->\nnothing new')
  assert.deepEqual(result, { summary: 'open: #1', update: 'nothing new' })
})

test('splitUpdate without markers keeps the text as update and reports no summary', () => {
  assert.deepEqual(splitUpdate('nothing new'), { summary: null, update: 'nothing new' })
})

const at = (body, text) => {
  const index = body.indexOf(text)
  assert.ok(index >= 0, `${text} is in the comment`)
  return index
}

const spoiler = (body) => {
  const start = body.indexOf('<details>')
  return start === -1 ? '' : body.slice(start, body.indexOf('</details>', start))
}

function update(previous, sha, keep = 2) {
  return renderUpdate(ru, {
    previousBody: previous,
    timestamp: `2026-12-01T10:00:0${sha.length}Z`,
    sha,
    summary: `Medium #1 open at ${sha}`,
    update: `update text ${sha}`,
    keep,
  }).body
}

test('first update shows summary, then the initial review unfolded, then the update', () => {
  const body = update(previousBody, 'eb7cb04')
  assert.ok(at(body, '### Резюме — `eb7cb04`') < at(body, '### Initial review — 2026-12-01T09:45:32Z'))
  assert.ok(at(body, '### Initial review') < at(body, '### Update —'))
  assert.ok(body.includes('1. finding one'))
  assert.ok(!body.includes('<details>'), 'nothing to fold yet')
})

test('later updates fold earlier updates and keep the initial review outside the spoiler', () => {
  const second = update(update(previousBody, 'aaaaaaa'), 'bbbbbbb')
  assert.equal(second.split('### Initial review').length - 1, 1, 'initial review appears once')
  assert.ok(at(second, '### Резюме — `bbbbbbb`') < at(second, '### Initial review'))
  assert.ok(at(second, '### Initial review') < at(second, '<details>'))
  assert.ok(!spoiler(second).includes('### Initial review'))
  assert.ok(spoiler(second).includes('update text aaaaaaa'))
  assert.ok(at(second, '</details>') < at(second, 'update text bbbbbbb'))
  assert.ok(!second.includes('Medium #1 open at aaaaaaa'), 'old summaries are replaced, not kept')
})

test('the spoiler keeps only the latest updates', () => {
  let body = previousBody
  for (const sha of ['a111111', 'b222222', 'c333333', 'd444444']) body = update(body, sha)
  const folded = spoiler(body)
  assert.ok(!folded.includes('update text a111111'))
  assert.ok(folded.includes('update text b222222'))
  assert.ok(folded.includes('update text c333333'))
  assert.ok(body.includes('### Initial review'))
})

test('a comment in the old layout, with the initial review inside the spoiler, is migrated', () => {
  const oldLayout = [
    ru.marker,
    ru.title,
    '',
    '### Резюме — `aaaaaaa`',
    '',
    'old summary',
    '',
    '<!-- history:start -->',
    '<details><summary>Предыдущие итерации (1)</summary>',
    '',
    '### Initial review — 2026-12-01T09:45:32Z — `43c0fb3`',
    '',
    '1. finding one',
    '',
    '</details>',
    '<!-- history:end -->',
    '',
    '### Update — 2026-12-01T09:50:00Z — `aaaaaaa`',
    '',
    'update text aaaaaaa',
  ].join('\n')
  const body = update(oldLayout, 'bbbbbbb')
  assert.ok(at(body, '### Initial review') < at(body, '<details>'))
  assert.ok(spoiler(body).includes('update text aaaaaaa'))
  assert.ok(!body.includes('old summary'))
})

test('renderUpdate for a language without a comment yet renders summary and update without an empty spoiler', () => {
  const { body } = renderUpdate(LANGUAGES.en, {
    previousBody: '',
    timestamp: '2026-12-01T10:00:00Z',
    sha: 'eb7cb04',
    summary: 'Medium #1 finding one',
    update: 'nothing new',
    keep: 2,
  })
  assert.ok(body.startsWith(LANGUAGES.en.marker))
  assert.ok(body.includes('### Summary — `eb7cb04`'))
  assert.ok(body.includes('### Update — 2026-12-01T10:00:00Z — `eb7cb04`'))
  assert.ok(!body.includes('<details>'), 'no spoiler when there is no history')
  assert.ok(!body.includes('### Initial review'))
})

test('a huge initial review is cut so the update still fits the GitHub limit', () => {
  const huge = [ru.marker, ru.title, '', '### Initial review — 2026-12-01T09:45:32Z — `43c0fb3`', '', 'x'.repeat(65400)].join('\n')
  const body = update(huge, 'eb7cb04')
  assert.ok(body.length <= GITHUB_COMMENT_MAX, `${body.length} <= ${GITHUB_COMMENT_MAX}`)
  assert.ok(at(body, '### Резюме') < at(body, '### Initial review'))
  assert.ok(body.includes('update text eb7cb04'))
})

test('finding numbers are written without "#", so GitHub does not turn them into links to PRs', () => {
  const earlier = renderUpdate(ru, {
    previousBody,
    timestamp: '2026-12-01T10:00:00Z',
    sha: 'aaaaaaa',
    summary: null,
    update: '- ✅ FIXED #5 — old fix',
    keep: 2,
  }).body

  const body = renderUpdate(ru, {
    previousBody: earlier,
    timestamp: '2026-12-01T11:00:00Z',
    sha: 'bbbbbbb',
    summary: '- Medium #2 — forms bypass Zod\n- **Средний #4** — scope\n- Minor #11 — enabled',
    update: '- ✅ FIXED #1 — relative import\n- 🟡 PARTIAL #3 — toast added, color left',
    keep: 2,
  }).body

  for (const text of ['✅ FIXED 1 —', '🟡 PARTIAL 3 —', 'Medium 2 —', '**Средний 4**', 'Minor 11 —', '✅ FIXED 5 —']) {
    assert.ok(body.includes(text), `${text} in\n${body}`)
  }
  assert.doesNotMatch(body, /(FIXED|PARTIAL|Medium|Minor|Средний) #\d/)
})

test('references that are not finding numbers keep their "#"', () => {
  const body = renderUpdate(ru, {
    previousBody,
    timestamp: '2026-12-01T11:00:00Z',
    sha: 'bbbbbbb',
    summary: 'Same as PR #20',
    update: '- 🆕 New: `color: #333` in `Card.tsx:4`, see issue #12',
    keep: 2,
  }).body

  assert.ok(body.includes('PR #20'))
  assert.ok(body.includes('`color: #333`'))
  assert.ok(body.includes('issue #12'))
})

test('splitInitial returns summary and review from part markers', () => {
  assert.deepEqual(splitInitial('<!-- part:summary -->\nPR fully solves the task\n<!-- part:review -->\n## Medium\n\n1. one'), {
    summary: 'PR fully solves the task',
    review: '## Medium\n\n1. one',
  })
})

test('splitInitial without markers keeps the text as review and reports no summary', () => {
  assert.deepEqual(splitInitial('## Medium'), { summary: null, review: '## Medium' })
})

test('initial review shows the summary above the review, and the next update replaces it', () => {
  const initial = renderInitial(ru, {
    timestamp: '2026-12-01T09:45:32Z',
    sha: '43c0fb3',
    summary: 'PR implements half of the task',
    review: '## Medium\n\n1. finding one',
  })
  assert.ok(at(initial, '### Резюме — `43c0fb3`') < at(initial, '### Initial review — 2026-12-01T09:45:32Z'))
  assert.ok(at(initial, 'PR implements half of the task') < at(initial, '### Initial review'))

  const body = renderUpdate(ru, {
    previousBody: initial,
    timestamp: '2026-12-01T10:00:00Z',
    sha: 'eb7cb04',
    summary: 'PR fully solves the task, all found bugs are closed',
    update: '- ✅ FIXED 1 — done',
    keep: 2,
  }).body
  assert.equal(body.split('### Резюме').length - 1, 1, 'one summary block')
  assert.ok(!body.includes('PR implements half of the task'), 'the old summary is replaced')
  assert.ok(at(body, 'PR fully solves the task') < at(body, '### Initial review'))
  assert.ok(body.includes('1. finding one'))
})

test('initial review without a summary renders the review alone', () => {
  const body = renderInitial(ru, { timestamp: '2026-12-01T09:45:32Z', sha: '43c0fb3', summary: null, review: 'text' })
  assert.ok(!body.includes('### Резюме'))
  assert.ok(body.includes('text'))
})

test('initial review summary writes finding numbers without "#" too', () => {
  const body = renderInitial(ru, {
    timestamp: '2026-12-01T09:45:32Z',
    sha: '43c0fb3',
    summary: '**PR implements the task, but bugs remain: 1 Medium.**\n- Medium #2 — forms',
    review: 'see PR #20',
  })
  assert.ok(body.includes('- 🟠 Medium 2 — forms'), body)
  assert.ok(body.includes('PR #20'))
})

const updateAt = (previous, sha, minute, text, keep = 2) =>
  renderUpdate(ru, {
    previousBody: previous,
    timestamp: `2026-12-01T10:${minute}:00Z`,
    sha,
    summary: `state at ${sha} ${minute}`,
    update: text,
    keep,
  })

test('reruns on the same commit do not push updates of earlier commits out of the history', () => {
  let body = updateAt(previousBody, 'aaaaaaa', '01', '- ✅ FIXED 1 — real fix').body
  body = updateAt(body, 'bbbbbbb', '02', '- ✅ FIXED 3 — another fix').body
  body = updateAt(body, 'bbbbbbb', '03', 'nothing changed').body
  const result = updateAt(body, 'bbbbbbb', '04', 'nothing changed again')

  assert.ok(result.body.includes('- ✅ FIXED 1 — real fix'), result.body)
  assert.ok(result.body.includes('- ✅ FIXED 3 — another fix'))
  assert.ok(result.body.includes('nothing changed again'))
  assert.equal(result.dropped ?? result.total - result.kept, 0)
})

test('history keeps the updates of the last commits and drops older commits whole', () => {
  let body = updateAt(previousBody, 'aaaaaaa', '01', 'update a')
    .body
  body = updateAt(body, 'bbbbbbb', '02', 'update b').body
  body = updateAt(body, 'ccccccc', '03', 'update c1').body
  const result = updateAt(body, 'ccccccc', '04', 'update c2')

  assert.ok(!result.body.includes('update a'), result.body)
  assert.ok(result.body.includes('update b'))
  assert.ok(result.body.includes('update c1'))
  assert.ok(result.body.includes('update c2'))
})

test('a rerun on the same commit keeps the findings of the update it replaces', () => {
  let body = updateAt(previousBody, 'aaaaaaa', '01', '- ✅ FIXED 1 — real fix').body
  body = updateAt(body, 'aaaaaaa', '02', 'Commit unchanged: nothing changed').body

  assert.ok(body.includes('- ✅ FIXED 1 — real fix'), body)
  assert.ok(body.includes('Commit unchanged: nothing changed'))
})

test('the initial review is never replaced, even on the same commit', () => {
  const body = updateAt(previousBody, '43c0fb3', '01', 'nothing changed').body
  assert.ok(body.includes('### Initial review — 2026-12-01T09:45:32Z — `43c0fb3`'))
  assert.ok(body.includes('1. finding one'))
})

test('severity icons go in front of findings and section headings, once', () => {
  const body = renderInitial(ru, {
    timestamp: '2026-12-01T09:45:32Z',
    sha: '43c0fb3',
    summary: [
      '**The PR implements the task, but bugs remain: 1 High, 2 Medium.**',
      'High 1 — alias',
      '- Medium 2 — forms',
      '- 🟠 Medium 3 — already has its icon',
      '**Minor 7-11** — small things',
      '- Critical 12 — data loss',
    ].join('\n'),
    review: '### High\n\n**1. alias**\n\n## Medium\n\n**2. forms**\n\n### Minor\n\n**7. toast**',
  })

  for (const text of [
    '🔴 High 1 — alias',
    '- 🟠 Medium 2 — forms',
    '- 🟠 Medium 3 — already has its icon',
    '**🔵 Minor 7-11** — small things',
    '- 🛑 Critical 12 — data loss',
    '### 🔴 High',
    '## 🟠 Medium',
    '### 🔵 Minor',
    'bugs remain: 1 High, 2 Medium.',
  ]) {
    assert.ok(body.includes(text), `${text} in\n${body}`)
  }
  assert.ok(!body.includes('🟠 🟠'))
})

test('labelled finding numbers get the severity icon and lose their "#"', () => {
  const body = renderInitial(ru, {
    timestamp: '2026-12-01T09:45:32Z',
    sha: '43c0fb3',
    summary: '- High, п. 2 — alias\n- Medium, item #3 — forms\n- 🔁 REOPENED #4 — scope',
    review: 'text',
  })

  for (const text of ['- 🔴 High, п. 2 — alias', '- 🟠 Medium, item 3 — forms', '- 🔁 REOPENED 4 — scope']) {
    assert.ok(body.includes(text), `${text} in\n${body}`)
  }
})
