import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeCoverage, parseLcov, resolveSourcePath } from '../scripts/lib/lcov.mjs'

const shape = (records) => records.map((record) => [record.file, [...record.lines]])

test('parseLcov reads the line hits of every record and skips the other fields', () => {
  const records = parseLcov(
    [
      'TN:',
      'SF:lib/a.ts',
      'FN:1,a',
      'FNDA:1,a',
      'DA:1,1',
      'DA:2,0',
      'DA:5,3,abc',
      'LF:3',
      'LH:2',
      'BRDA:1,0,0,1',
      'end_of_record',
      'SF:lib/b.ts',
      'DA:7,0',
      'end_of_record',
      '',
    ].join('\n')
  )
  assert.deepEqual(shape(records), [
    ['lib/a.ts', [[1, 1], [2, 0], [5, 3]]],
    ['lib/b.ts', [[7, 0]]],
  ])
})

test('parseLcov accepts CRLF and a record without its end marker', () => {
  assert.deepEqual(shape(parseLcov('SF:lib/a.ts\r\nDA:1,2\r\n')), [['lib/a.ts', [[1, 2]]]])
})

test('resolveSourcePath finds the folder a relative path belongs to', () => {
  const files = new Set(['/repo/apps/web/lib/a.ts', '/repo/src/b.ts'])
  const exists = (path) => files.has(path)
  const resolve = (file, lcovPath) => resolveSourcePath({ file, lcovPath, root: '/repo', exists })
  assert.equal(resolve('lib/a.ts', '/repo/apps/web/coverage/lcov.info'), 'apps/web/lib/a.ts')
  assert.equal(resolve('src/b.ts', '/repo/coverage/lcov.info'), 'src/b.ts')
  assert.equal(resolve('/repo/src/b.ts', '/repo/apps/web/coverage/lcov.info'), 'src/b.ts')
  assert.equal(resolve('gone/c.ts', '/repo/coverage/lcov.info'), 'gone/c.ts')
})

test('mergeCoverage keeps the highest hit count of a line seen in two reports', () => {
  const merged = mergeCoverage([
    { file: 'src/a.js', lines: new Map([[1, 0], [2, 4]]) },
    { file: 'src/a.js', lines: new Map([[1, 2], [2, 0], [3, 0]]) },
    { file: 'src/b.js', lines: new Map([[9, 1]]) },
  ])
  assert.deepEqual(
    [...merged].map(([file, lines]) => [file, [...lines].sort((a, b) => a[0] - b[0])]),
    [
      ['src/a.js', [[1, 2], [2, 4], [3, 0]]],
      ['src/b.js', [[9, 1]]],
    ]
  )
})
