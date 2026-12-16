const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/
const ESCAPES = { n: '\n', t: '\t' }

function unquote(quoted) {
  const text = quoted.slice(1, -1)
  const bytes = []
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '\\') {
      bytes.push(...Buffer.from(text[index]))
      continue
    }
    const octal = text.slice(index + 1, index + 4)
    if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(parseInt(octal, 8))
      index += 3
      continue
    }
    const next = text[index + 1] ?? ''
    bytes.push(...Buffer.from(ESCAPES[next] ?? next))
    index += 1
  }
  return Buffer.from(bytes).toString('utf8')
}

function newPath(header) {
  let path = header.slice(4)
  if (path.endsWith('\t')) path = path.slice(0, -1)
  if (path.startsWith('"') && path.endsWith('"')) path = unquote(path)
  if (path === '/dev/null') return null
  return path.startsWith('b/') ? path.slice(2) : path
}

export function parseChangedLines(diff) {
  const changed = new Map()
  let file = null
  let oldLeft = 0
  let newLeft = 0
  let next = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('\\')) continue
    if (newLeft > 0 && line.startsWith('+')) {
      if (file) changed.get(file).add(next)
      next += 1
      newLeft -= 1
      continue
    }
    if (oldLeft > 0 && line.startsWith('-')) {
      oldLeft -= 1
      continue
    }
    oldLeft = 0
    newLeft = 0
    if (line.startsWith('diff --git ')) {
      file = null
      continue
    }
    if (line.startsWith('+++ ')) {
      file = newPath(line)
      continue
    }
    const hunk = HUNK.exec(line)
    if (!hunk) continue
    oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1])
    next = Number(hunk[2])
    newLeft = hunk[3] === undefined ? 1 : Number(hunk[3])
    if (file && newLeft > 0 && !changed.has(file)) changed.set(file, new Set())
  }
  return changed
}
