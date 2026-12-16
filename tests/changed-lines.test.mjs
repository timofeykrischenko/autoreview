import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseChangedLines } from '../scripts/lib/changed-lines.mjs'

const shape = (changed) => [...changed].map(([file, lines]) => [file, [...lines]])

test('parseChangedLines collects the new-side lines of every hunk', () => {
  const diff = [
    'diff --git a/src/a.js b/src/a.js',
    'index 1111111..2222222 100644',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -2 +2 @@',
    '-old',
    '+new',
    '@@ -10,0 +11,3 @@ function x() {',
    '+one',
    '+two',
    '+three',
    '@@ -20,2 +22,0 @@',
    '-gone',
    '-gone too',
    'diff --git a/src/new.js b/src/new.js',
    'new file mode 100644',
    'index 0000000..3333333',
    '--- /dev/null',
    '+++ b/src/new.js',
    '@@ -0,0 +1,2 @@',
    '+a',
    '+b',
    '\\ No newline at end of file',
    'diff --git a/src/dead.js b/src/dead.js',
    'deleted file mode 100644',
    'index 4444444..0000000',
    '--- a/src/dead.js',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-x',
    '-y',
    '',
  ].join('\n')
  assert.deepEqual(shape(parseChangedLines(diff)), [
    ['src/a.js', [2, 11, 12, 13]],
    ['src/new.js', [1, 2]],
  ])
})

test('parseChangedLines does not take an added line that looks like a file header for one', () => {
  const diff = [
    'diff --git a/notes.md b/notes.md',
    '--- a/notes.md',
    '+++ b/notes.md',
    '@@ -3,0 +4,2 @@',
    '+++ b/other.md',
    '+@@ -1 +1 @@',
    '@@ -9 +11 @@',
    '-x',
    '+y',
  ].join('\n')
  assert.deepEqual(shape(parseChangedLines(diff)), [['notes.md', [4, 5, 11]]])
})

test('parseChangedLines reads a path with a space and a quoted path', () => {
  const diff = [
    'diff --git a/src/my file.js b/src/my file.js',
    '--- a/src/my file.js\t',
    '+++ b/src/my file.js\t',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    'diff --git "a/src/q\\"uote.js" "b/src/q\\"uote.js"',
    '--- "a/src/q\\"uote.js"',
    '+++ "b/src/q\\"uote.js"',
    '@@ -0,0 +7 @@',
    '+c',
  ].join('\n')
  assert.deepEqual(shape(parseChangedLines(diff)), [
    ['src/my file.js', [1]],
    ['src/q"uote.js', [7]],
  ])
})

test('parseChangedLines leaves out a file that was only renamed', () => {
  const diff = [
    'diff --git a/src/old.js b/src/new.js',
    'similarity index 100%',
    'rename from src/old.js',
    'rename to src/new.js',
  ].join('\n')
  assert.deepEqual(shape(parseChangedLines(diff)), [])
})
