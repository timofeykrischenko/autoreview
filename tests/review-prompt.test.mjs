import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LANGUAGES } from '../scripts/lib/review-comment.mjs'
import { buildPrompt, buildSummaryPrompt } from '../scripts/lib/review-prompt.mjs'

const base = {
  pr: '100',
  repo: 'Halo-OS/haloai-agents-ai',
  sha: 'eb7cb04',
  standardsContext: null,
  taskContext: null,
  notes: [],
}

test('initial prompt runs /review for the PR', () => {
  const prompt = buildPrompt({ ...base, previousBody: null, languages: [LANGUAGES.ru] })
  assert.ok(prompt.includes('Run `/review 100` for repository Halo-OS/haloai-agents-ai.'))
})

test('bilingual follow-up prompt spells out part markers inside every language block', () => {
  const prompt = buildPrompt({
    ...base,
    previousBody: 'previous review',
    languages: [LANGUAGES.ru, LANGUAGES.en],
  })
  const skeleton = [
    '<!-- lang:ru -->',
    '<!-- part:summary -->',
    '<!-- part:update -->',
    '<!-- lang:en -->',
    '<!-- part:summary -->',
    '<!-- part:update -->',
  ]
  let from = 0
  for (const marker of skeleton) {
    const at = prompt.indexOf(marker, from)
    assert.ok(at >= 0, `${marker} appears in order after position ${from}`)
    from = at + marker.length
  }
})

test('single-language follow-up prompt shows summary and update markers', () => {
  const prompt = buildPrompt({ ...base, previousBody: 'previous review', languages: [LANGUAGES.ru] })
  assert.ok(prompt.indexOf('<!-- part:summary -->') < prompt.indexOf('<!-- part:update -->'))
  assert.ok(!prompt.includes('<!-- lang:'))
})

test('summary prompt carries the previous review and this update and asks for the summary only', () => {
  const prompt = buildSummaryPrompt({
    language: LANGUAGES.en,
    previousBody: 'PREVIOUS-REVIEW-BODY',
    update: 'THIS-UPDATE',
    sha: 'eb7cb04',
  })
  assert.ok(prompt.includes('PREVIOUS-REVIEW-BODY'))
  assert.ok(prompt.includes('THIS-UPDATE'))
  assert.ok(prompt.includes('English'))
  assert.ok(prompt.includes('eb7cb04'))
  assert.ok(/only the summary/i.test(prompt))
})

test('prompt tells the reviewer that Google Docs linked from CLAUDE.md are part of the standards', () => {
  const prompt = buildPrompt({
    ...base,
    standardsContext: '## Project standards (CLAUDE.md)',
    previousBody: null,
    languages: [LANGUAGES.ru],
  })
  assert.ok(prompt.includes('CLAUDE.md (full text in prompt below) + Confluence pages and Google Docs linked from it'))
  assert.ok(prompt.includes('Project standards (CLAUDE.md + linked Confluence pages and Google Docs):'))
})

test('follow-up and summary prompts ask for finding numbers without "#"', () => {
  const followUp = buildPrompt({ ...base, previousBody: 'previous review', languages: [LANGUAGES.ru] })
  const summary = buildSummaryPrompt({ language: LANGUAGES.ru, previousBody: 'previous', update: 'update', sha: 'eb7cb04' })
  for (const prompt of [followUp, summary]) {
    assert.ok(prompt.includes('Write finding numbers without "#"'), prompt)
  }
})

const VERDICT = 'First line of the SUMMARY: the verdict on the whole PR'

test('every prompt that writes a summary asks for the verdict on the whole PR first', () => {
  const initial = buildPrompt({ ...base, previousBody: null, languages: [LANGUAGES.ru] })
  const followUp = buildPrompt({ ...base, previousBody: 'previous review', languages: [LANGUAGES.ru] })
  const summary = buildSummaryPrompt({ language: LANGUAGES.ru, previousBody: 'previous', update: 'update', sha: 'eb7cb04' })
  for (const prompt of [initial, followUp, summary]) {
    assert.ok(prompt.includes(VERDICT), prompt)
    assert.ok(prompt.includes('how much of the task from the task tracker it implements'), prompt)
    assert.ok(prompt.includes('whether the bugs found are closed'), prompt)
  }
})

test('initial prompt asks for a summary part and a review part in every language', () => {
  const prompt = buildPrompt({ ...base, previousBody: null, languages: [LANGUAGES.ru, LANGUAGES.en] })
  const skeleton = [
    '<!-- lang:ru -->',
    '<!-- part:summary -->',
    '<!-- part:review -->',
    '<!-- lang:en -->',
    '<!-- part:summary -->',
    '<!-- part:review -->',
  ]
  let from = 0
  for (const marker of skeleton) {
    const at = prompt.indexOf(marker, from)
    assert.ok(at >= 0, `${marker} appears in order after position ${from}`)
    from = at + marker.length
  }
})

test('initial prompt asks for finding numbers without "#" in the summary', () => {
  const prompt = buildPrompt({ ...base, previousBody: null, languages: [LANGUAGES.ru] })
  assert.ok(prompt.includes('Write finding numbers without "#"'), prompt)
})

test('summary prompts make the summary the state of record: closed numbers listed, closed findings stay closed', () => {
  const followUp = buildPrompt({ ...base, previousBody: 'previous review', languages: [LANGUAGES.ru] })
  const summary = buildSummaryPrompt({ language: LANGUAGES.ru, previousBody: 'previous', update: 'update', sha: 'eb7cb04' })
  for (const prompt of [followUp, summary]) {
    assert.ok(prompt.includes('Last line of the SUMMARY: ✅ and the numbers of every closed finding'), prompt)
    assert.ok(prompt.includes('The previous SUMMARY is the state of record'), prompt)
    assert.ok(prompt.includes('A finding the previous SUMMARY lists as closed stays closed'), prompt)
  }
})

test('every prompt asks for a severity icon in front of each finding', () => {
  const initial = buildPrompt({ ...base, previousBody: null, languages: [LANGUAGES.ru] })
  const followUp = buildPrompt({ ...base, previousBody: 'previous review', languages: [LANGUAGES.ru] })
  const summary = buildSummaryPrompt({ language: LANGUAGES.ru, previousBody: 'previous', update: 'update', sha: 'eb7cb04' })
  for (const prompt of [initial, followUp, summary]) {
    assert.ok(prompt.includes('🛑 Critical, 🔴 High, 🟠 Medium, 🔵 Minor'), prompt)
  }
})

test('the closed-findings line is written in the language of each summary', () => {
  const bilingual = buildPrompt({ ...base, previousBody: 'previous review', languages: [LANGUAGES.ru, LANGUAGES.en] })
  assert.ok(bilingual.includes('`✅ Закрыты: 1, 3–10` in Russian'), bilingual)
  assert.ok(bilingual.includes('`✅ Closed: 1, 3–10` in English'), bilingual)

  const ruSummary = buildSummaryPrompt({ language: LANGUAGES.ru, previousBody: 'p', update: 'u', sha: 'eb7cb04' })
  assert.ok(ruSummary.includes('`✅ Закрыты: 1, 3–10` in Russian'), ruSummary)
  assert.ok(!ruSummary.includes('✅ Closed:'), ruSummary)
})

const statefulPrompts = (languages) => [
  buildPrompt({ ...base, previousBody: 'previous review', languages }),
  buildSummaryPrompt({ language: languages[0], previousBody: 'previous', update: 'update', sha: 'eb7cb04' }),
]

test('a regression keeps its original finding number instead of becoming a new finding', () => {
  for (const prompt of statefulPrompts([LANGUAGES.ru])) {
    assert.ok(prompt.includes('🔁 REOPENED'), prompt)
    assert.ok(prompt.includes('under its ORIGINAL number'), prompt)
    assert.ok(prompt.includes('the same defect under two numbers'), prompt)
    assert.doesNotMatch(prompt, /report (it|those) as 🆕 New/)
  }
})

test('every prompt labels the finding number, so it does not read as a count of findings', () => {
  const initial = buildPrompt({ ...base, previousBody: null, languages: [LANGUAGES.ru] })
  for (const prompt of [initial, ...statefulPrompts([LANGUAGES.ru])]) {
    assert.ok(prompt.includes('`🔴 High, п. 2 — …`'), prompt)
    assert.ok(!prompt.includes('`Medium 2 — …`'), prompt)
  }
  const bilingual = buildPrompt({ ...base, previousBody: 'previous review', languages: [LANGUAGES.ru, LANGUAGES.en] })
  assert.ok(bilingual.includes('`🔴 High, п. 2 — …` in Russian'), bilingual)
  assert.ok(bilingual.includes('`🔴 High, item 2 — …` in English'), bilingual)
})
