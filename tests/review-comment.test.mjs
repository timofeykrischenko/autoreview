import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LANGUAGES, renderUpdate, splitTagged, splitUpdate } from '../scripts/lib/review-comment.mjs'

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

test('renderUpdate puts the summary above the folded history', () => {
  const { body } = renderUpdate(ru, {
    previousBody,
    timestamp: '2026-12-01T10:00:00Z',
    sha: 'eb7cb04',
    summary: 'Medium #1 finding one',
    update: 'nothing new',
    keep: 2,
  })
  const summaryAt = body.indexOf('### Резюме — `eb7cb04`')
  assert.ok(summaryAt > 0, 'summary heading is rendered')
  assert.ok(summaryAt < body.indexOf('<details>'), 'summary sits outside and above the spoiler')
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
