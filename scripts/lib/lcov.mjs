import { dirname, isAbsolute, join, relative, sep } from 'node:path'

const posix = (path) => path.split(sep).join('/')

export function parseLcov(text) {
  const records = []
  let current = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('SF:')) {
      current = { file: line.slice(3), lines: new Map() }
      records.push(current)
    } else if (line.startsWith('DA:') && current) {
      const [number, hits] = line.slice(3).split(',')
      current.lines.set(Number(number), Number(hits))
    } else if (line === 'end_of_record') {
      current = null
    }
  }
  return records
}

export function resolveSourcePath({ file, lcovPath, root, exists }) {
  if (isAbsolute(file)) return posix(relative(root, file))
  let dir = dirname(lcovPath)
  while (dir === root || dir.startsWith(root + sep)) {
    if (exists(join(dir, file))) return posix(relative(root, join(dir, file)))
    if (dir === root) break
    dir = dirname(dir)
  }
  return posix(file)
}

export function mergeCoverage(records) {
  const merged = new Map()
  for (const { file, lines } of records) {
    const target = merged.get(file) ?? new Map()
    for (const [line, hits] of lines) target.set(line, Math.max(hits, target.get(line) ?? 0))
    merged.set(file, target)
  }
  return merged
}
