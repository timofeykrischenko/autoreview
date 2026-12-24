import { GITHUB_COMMENT_MAX, fitToLimit } from './gh-comment.mjs'

export const LANGUAGES = {
  ru: {
    code: 'ru',
    name: 'Russian',
    marker: '<!-- claude-auto-review v1 -->',
    title: '## 🤖 Claude auto-review',
    summaryTitle: 'Резюме',
    closedLabel: 'Закрыты',
    findingLabel: 'п.',
    historyLabel: (kept, history) =>
      history.dropped > 0
        ? `Предыдущие обновления: последние ${kept} из ${history.total}`
        : `Предыдущие обновления (${history.total})`,
    truncated: `> _(обрезано до лимита GitHub ${GITHUB_COMMENT_MAX} символов, показаны последние итерации)_\n\n`,
  },
  en: {
    code: 'en',
    name: 'English',
    marker: '<!-- claude-auto-review v1 en -->',
    title: '## 🤖 Claude auto-review (English)',
    summaryTitle: 'Summary',
    closedLabel: 'Closed',
    findingLabel: 'item',
    historyLabel: (kept, history) =>
      history.dropped > 0
        ? `Previous updates: the last ${kept} of ${history.total}`
        : `Previous updates (${history.total})`,
    truncated: `> _(truncated to the GitHub limit of ${GITHUB_COMMENT_MAX} characters, showing the latest iterations)_\n\n`,
  },
}

export const HISTORY_START = '<!-- history:start -->'
export const HISTORY_END = '<!-- history:end -->'

export function resolveLanguages(codes = 'ru') {
  return codes
    .split(',')
    .map((code) => code.trim().toLowerCase())
    .filter(Boolean)
    .map((code) => {
      if (!LANGUAGES[code]) throw new Error(`unknown review language: ${code}`)
      return LANGUAGES[code]
    })
}

export const tagLine = (tag, value) => `<!-- ${tag}:${value} -->`

export function splitTagged(output, tag) {
  const parts = new Map()
  const pattern = new RegExp(`^[ \\t]*<!--[ \\t]*${tag}[ \\t]*:[ \\t]*([a-z]+)[ \\t]*-->[ \\t]*$`, 'gim')
  const matches = [...output.matchAll(pattern)]

  for (const [index, match] of matches.entries()) {
    const start = match.index + match[0].length
    const end = index + 1 < matches.length ? matches[index + 1].index : output.length
    const text = output.slice(start, end).trim()
    if (text) parts.set(match[1].toLowerCase(), text)
  }

  return parts
}

function splitSections(text) {
  return text
    .split(/\n(?=### (?:Initial review|Update) — \d{4}-)/)
    .map((section) => section.replace(/\n*-{3,}\s*$/, '').trim())
    .filter(Boolean)
}

const sectionSha = (section) => section.match(/^### Update — \S+ — `([^`]+)`/)?.[1] ?? section

export function keepRecentSections(text, keep) {
  const sections = splitSections(text)
  const initial = sections[0]?.startsWith('### Initial review') ? sections[0] : ''
  const updates = sections.slice(initial ? 1 : 0)
  const recentShas = new Set(
    keep > 0 ? [...new Set(updates.map(sectionSha))].slice(-keep) : []
  )
  const kept = updates.filter((section) => recentShas.has(sectionSha(section)))
  return {
    initial,
    text: kept.join('\n\n'),
    total: updates.length,
    dropped: updates.length - kept.length,
  }
}

export function foldPreviousSections(previousBody) {
  const firstSection = previousBody.search(/^### (?:Initial review|Update) — \d{4}-/m)
  if (firstSection === -1) return ''
  return previousBody
    .slice(firstSection)
    .replace(new RegExp(`^${HISTORY_START}\\n<details><summary>.*</summary>$`, 'gm'), '')
    .replace(new RegExp(`^</details>\\n${HISTORY_END}$`, 'gm'), '')
    .trim()
}

const FINDING_NUMBER =
  /(FIXED|PARTIAL|REOPENED|Critical|High|Medium|Minor|Major|Low|Критич\p{L}*|Высок\p{L}*|Средн\p{L}*|Минор\p{L}*|Низк\p{L}*)(\s+|,\s+(?:п\.|item)\s+)#(\d+)\b/gu

export function unlinkFindingNumbers(text) {
  return text.replace(FINDING_NUMBER, '$1$2$3')
}

const SEVERITY_ICONS = { Critical: '🛑', High: '🔴', Medium: '🟠', Minor: '🔵' }
const SEVERITY_AT_LINE_START =
  /^(#{2,4}[ \t]+|[ \t]*(?:[-*][ \t]+)?(?:\*\*)?)(Critical|High|Medium|Minor)(?=[ \t]+\d|,[ \t]+(?:п\.|item)[ \t]|[ \t]*$|\*\*)/gm

export function addSeverityIcons(text) {
  return text.replace(SEVERITY_AT_LINE_START, (_, prefix, severity) => `${prefix}${SEVERITY_ICONS[severity]} ${severity}`)
}

const decorate = (text) => addSeverityIcons(unlinkFindingNumbers(text))

export function renderInitial(language, { timestamp, sha, summary: rawSummary = null, review: rawReview }) {
  const summary = rawSummary && decorate(rawSummary)
  const review = decorate(rawReview)
  const summaryBlock = summary ? [`### ${language.summaryTitle} — \`${sha}\``, '', summary, ''] : []
  const render = (text) =>
    [
      language.marker,
      language.title,
      '',
      ...summaryBlock,
      `### Initial review — ${timestamp} — \`${sha}\``,
      '',
      text,
    ].join('\n')
  return fitToLimit(render, review, language.truncated)
}

export function renderUpdate(language, { previousBody, timestamp, sha, summary: rawSummary, update: rawUpdate, keep }) {
  const history = keepRecentSections(decorate(foldPreviousSections(previousBody)), keep)
  const summary = rawSummary && decorate(rawSummary)
  const update = decorate(rawUpdate)
  const summaryBlock = summary ? [`### ${language.summaryTitle} — \`${sha}\``, '', summary, ''] : []
  const render = (initial, historyText) =>
    [
      language.marker,
      language.title,
      '',
      ...summaryBlock,
      ...(initial ? [initial, ''] : []),
      ...(history.total > 0
        ? [
            HISTORY_START,
            `<details><summary>${language.historyLabel(history.total - history.dropped, history)}</summary>`,
            '',
            historyText,
            '',
            '</details>',
            HISTORY_END,
            '',
          ]
        : []),
      `### Update — ${timestamp} — \`${sha}\``,
      '',
      update,
    ].join('\n')

  const overflow = render(history.initial, '').length - GITHUB_COMMENT_MAX
  const initial =
    overflow > 0 ? `${history.initial.slice(0, Math.max(0, history.initial.length - overflow - 2))}\n…` : history.initial

  return {
    body: fitToLimit((historyText) => render(initial, historyText), history.text, language.truncated),
    kept: history.total - history.dropped,
    total: history.total,
  }
}

export function splitInitial(text) {
  const parts = splitTagged(text, 'part')
  if (parts.size === 0) return { summary: null, review: text }
  return { summary: parts.get('summary') ?? null, review: parts.get('review') ?? '' }
}

export function splitUpdate(text) {
  const parts = splitTagged(text, 'part')
  if (parts.size === 0) return { summary: null, update: text }
  return { summary: parts.get('summary') ?? null, update: parts.get('update') ?? '' }
}
