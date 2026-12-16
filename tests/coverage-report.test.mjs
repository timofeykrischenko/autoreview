import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  evaluatePatch,
  formatPercent,
  lineRanges,
  renderReport,
  totalCoverage,
} from '../scripts/lib/coverage-report.mjs'

const MARKER = '<!-- coverage-gate v1 -->'

const coverage = new Map([
  ['src/a.js', new Map([[1, 1], [2, 1], [3, 1], [4, 0], [5, 1]])],
  ['src/b.js', new Map([[1, 0], [2, 0]])],
])

test('evaluatePatch counts only the changed lines that can run', () => {
  const changed = new Map([
    ['src/a.js', new Set([2, 4, 5, 6])],
    ['docs/readme.md', new Set([1, 2, 3])],
  ])
  assert.deepEqual(evaluatePatch(coverage, changed, 80), {
    covered: 2,
    total: 3,
    percent: 200 / 3,
    passed: false,
    files: [{ file: 'src/a.js', covered: 2, total: 3, uncovered: [4] }],
  })
})

test('evaluatePatch passes at the threshold and lists every file it counted', () => {
  const changed = new Map([
    ['src/a.js', new Set([1, 2, 3, 5])],
    ['src/b.js', new Set([1])],
  ])
  const result = evaluatePatch(coverage, changed, 80)
  assert.equal(result.percent, 80)
  assert.equal(result.passed, true)
  assert.deepEqual(result.files, [
    { file: 'src/a.js', covered: 4, total: 4, uncovered: [] },
    { file: 'src/b.js', covered: 0, total: 1, uncovered: [1] },
  ])
})

test('evaluatePatch has nothing to gate when no changed line can run', () => {
  const changed = new Map([['docs/readme.md', new Set([1])], ['src/a.js', new Set([40])]])
  assert.deepEqual(evaluatePatch(coverage, changed, 80), {
    covered: 0,
    total: 0,
    percent: null,
    passed: true,
    files: [],
  })
})

test('totalCoverage sums the lines of every file', () => {
  assert.deepEqual(totalCoverage(coverage), { covered: 4, total: 7, percent: 400 / 7 })
  assert.deepEqual(totalCoverage(new Map()), { covered: 0, total: 0, percent: null })
})

test('lineRanges folds neighbours into ranges', () => {
  assert.equal(lineRanges([9, 3, 4, 5, 12, 13]), '3-5, 9, 12-13')
  assert.equal(lineRanges([]), '')
})

test('renderReport starts with the marker and shows a failed gate with its lines', () => {
  const patch = evaluatePatch(coverage, new Map([['src/a.js', new Set([2, 4, 5])]]), 80)
  const report = renderReport({
    marker: MARKER,
    sha: 'abc1234',
    baseRef: 'master',
    threshold: 80,
    patch,
    total: totalCoverage(coverage),
  })
  assert.equal(
    report,
    [
      MARKER,
      '## 🧪 Coverage — `abc1234`',
      '',
      '- 🎯 Changed lines (vs `master`): ❌ **66.6%** (2 of 3), threshold 80%',
      '- 📊 Whole project (lines): **57.1%** (4 of 7), informational',
      '',
      '<details><summary>Uncovered changed lines</summary>',
      '',
      '| File | Covered | Uncovered lines |',
      '|---|---|---|',
      '| `src/a.js` | 2 of 3 | 4 |',
      '',
      '</details>',
      '',
    ].join('\n')
  )
})

test('renderReport shows a passed gate without the details', () => {
  const patch = evaluatePatch(coverage, new Map([['src/a.js', new Set([1, 2])]]), 80)
  const report = renderReport({
    marker: MARKER,
    sha: 'abc1234',
    baseRef: 'master',
    threshold: 80,
    patch,
    total: totalCoverage(coverage),
  })
  assert.equal(
    report,
    [
      MARKER,
      '## 🧪 Coverage — `abc1234`',
      '',
      '- 🎯 Changed lines (vs `master`): ✅ **100%** (2 of 2), threshold 80%',
      '- 📊 Whole project (lines): **57.1%** (4 of 7), informational',
      '',
    ].join('\n')
  )
})

test('renderReport says so when there is nothing to gate', () => {
  const patch = evaluatePatch(coverage, new Map([['docs/readme.md', new Set([1])]]), 80)
  const report = renderReport({
    marker: MARKER,
    sha: 'abc1234',
    baseRef: 'master',
    threshold: 80,
    patch,
    total: totalCoverage(coverage),
  })
  assert.match(report, /- 🎯 Changed lines \(vs `master`\): ✅ none in the coverage scope, nothing to gate\n/)
})

test('renderReport outside a pull request shows the whole project only', () => {
  const report = renderReport({
    marker: MARKER,
    sha: 'abc1234',
    baseRef: '',
    threshold: 80,
    patch: null,
    total: totalCoverage(new Map()),
  })
  assert.equal(
    report,
    [MARKER, '## 🧪 Coverage — `abc1234`', '', '- 📊 Whole project (lines): **n/a**, informational', ''].join('\n')
  )
})

test('renderReport caps the table at fifty files', () => {
  const many = new Map()
  const changed = new Map()
  for (let index = 1; index <= 53; index += 1) {
    const file = `src/f${String(index).padStart(2, '0')}.js`
    many.set(file, new Map([[1, 0]]))
    changed.set(file, new Set([1]))
  }
  const report = renderReport({
    marker: MARKER,
    sha: 'abc1234',
    baseRef: 'master',
    threshold: 80,
    patch: evaluatePatch(many, changed, 80),
    total: totalCoverage(many),
  })
  assert.equal(report.split('\n').filter((line) => line.startsWith('| `src/')).length, 50)
  assert.match(report, /\n3 more files not shown\n/)
})

test('a percent is cut to one decimal and never rounded up to the threshold', () => {
  assert.equal(formatPercent(79.96), '79.9')
  assert.equal(formatPercent(200 / 3), '66.6')
  assert.equal(formatPercent(80.3), '80.3')
  assert.equal(formatPercent(100), '100')
  assert.equal(formatPercent(null), 'n/a')

  const lines = Array.from({ length: 2500 }, (_, index) => index + 1)
  const hits = new Map(lines.map((line) => [line, line <= 1999 ? 1 : 0]))
  const patch = evaluatePatch(new Map([['src/big.js', hits]]), new Map([['src/big.js', new Set(lines)]]), 80)
  const report = renderReport({
    marker: MARKER,
    sha: 'abc1234',
    baseRef: 'master',
    threshold: 80,
    patch,
    total: totalCoverage(new Map([['src/big.js', hits]])),
  })

  assert.equal(patch.passed, false)
  assert.ok(report.includes('❌ **79.9%** (1999 of 2500), threshold 80%'), report.split('\n')[3])
})
