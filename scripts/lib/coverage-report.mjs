const MAX_ROWS = 50

const percent = (covered, total) => (total ? (covered * 100) / total : null)

export const formatPercent = (value) => (value === null ? 'n/a' : String(Math.floor(value * 10 + 1e-9) / 10))

export function evaluatePatch(coverage, changed, threshold) {
  const files = []
  for (const [file, lines] of changed) {
    const hits = coverage.get(file)
    if (!hits) continue
    const runnable = [...lines].filter((line) => hits.has(line)).sort((a, b) => a - b)
    if (!runnable.length) continue
    const uncovered = runnable.filter((line) => !(hits.get(line) > 0))
    files.push({ file, covered: runnable.length - uncovered.length, total: runnable.length, uncovered })
  }
  files.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  const covered = files.reduce((sum, file) => sum + file.covered, 0)
  const total = files.reduce((sum, file) => sum + file.total, 0)
  return {
    covered,
    total,
    percent: percent(covered, total),
    passed: total === 0 || covered * 100 >= threshold * total,
    files,
  }
}

export function totalCoverage(coverage) {
  let covered = 0
  let total = 0
  for (const lines of coverage.values()) {
    for (const hits of lines.values()) {
      total += 1
      if (hits > 0) covered += 1
    }
  }
  return { covered, total, percent: percent(covered, total) }
}

export function lineRanges(lines) {
  const ranges = []
  for (const line of [...lines].sort((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last && line === last[1] + 1) last[1] = line
    else ranges.push([line, line])
  }
  return ranges.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(', ')
}

function patchLine({ baseRef, threshold, patch }) {
  const head = `- 🎯 Changed lines (vs \`${baseRef}\`): `
  if (patch.percent === null) return `${head}✅ none in the coverage scope, nothing to gate`
  const mark = patch.passed ? '✅' : '❌'
  return `${head}${mark} **${formatPercent(patch.percent)}%** (${patch.covered} of ${patch.total}), threshold ${threshold}%`
}

function totalLine(total) {
  const head = '- 📊 Whole project (lines): '
  if (total.percent === null) return `${head}**n/a**, informational`
  return `${head}**${formatPercent(total.percent)}%** (${total.covered} of ${total.total}), informational`
}

export function renderReport({ marker, sha, baseRef, threshold, patch, total }) {
  const lines = [marker, `## 🧪 Coverage — \`${sha}\``, '']
  if (patch) lines.push(patchLine({ baseRef, threshold, patch }))
  lines.push(totalLine(total), '')
  const uncovered = patch ? patch.files.filter((file) => file.uncovered.length) : []
  if (uncovered.length) {
    lines.push('<details><summary>Uncovered changed lines</summary>', '')
    lines.push('| File | Covered | Uncovered lines |', '|---|---|---|')
    for (const file of uncovered.slice(0, MAX_ROWS)) {
      lines.push(`| \`${file.file}\` | ${file.covered} of ${file.total} | ${lineRanges(file.uncovered)} |`)
    }
    if (uncovered.length > MAX_ROWS) lines.push('', `${uncovered.length - MAX_ROWS} more files not shown`)
    lines.push('', '</details>', '')
  }
  return lines.join('\n')
}
