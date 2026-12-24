import { tagLine } from './review-comment.mjs'

const BASE_CONVENTIONS = [
  '- Entry point: CLAUDE.md (full text in prompt below) + Confluence pages and Google Docs linked from it.',
  '- Task context below may add the Jira or Linear task with its Confluence pages or Google Docs.',
  '- On conflict, Confluence pages, Google Docs linked from CLAUDE.md (and ADRs) override repo docs.',
]

const VERDICT_LINES = [
  'First line of the SUMMARY: the verdict on the whole PR in one sentence, in bold: how much of the task from the task tracker it implements (fully / about half, naming what is missing / not at all) and whether the bugs found are closed (all closed / which severities are still open).',
  'Verdict examples: "The PR fully solves the task, all bugs found are closed." / "The PR implements about half of the task from the tracker: X and Y are missing." / "The PR implements the task, but bugs remain: 1 High, 2 Medium."',
  'No task context? The verdict judges the bugs only and says the task was not found in the tracker.',
]

const ICON_LINE =
  'Put the severity icon in front of every finding and every finding line: 🛑 Critical, 🔴 High, 🟠 Medium, 🔵 Minor. Status icons stay as they are: ✅ FIXED, 🟡 PARTIAL, 🔁 REOPENED, 🆕 New.'

const numberLine = (languages) =>
  `Write finding numbers without "#" (GitHub turns #N into a link to PR N) and label them, so a number never reads as a count: ${languages
    .map((language) => `\`🔴 High, ${language.findingLabel} 2 — …\` in ${language.name}`)
    .join(', ')}. After a status the bare number is enough: \`✅ FIXED 1 — …\`.`

const stateLines = (languages) => [
  'The previous SUMMARY is the state of record: it lists what is still open and what is closed, even when the updates that closed them are no longer in the comment.',
  'A finding the previous SUMMARY lists as closed stays closed. Reopen it only when the diff shows the bug again: report it as 🔁 REOPENED under its ORIGINAL number with the reason, and take that number off the closed list.',
  'A number belongs to one defect for the whole life of the PR. If the previous review lists the same defect under two numbers, keep the lowest one everywhere and stop using the other. 🆕 New and the next free number are only for defects never reported before.',
  `Last line of the SUMMARY: ✅ and the numbers of every closed finding, earlier ones included, in the language of that SUMMARY: ${languages
    .map((language) => `\`✅ ${language.closedLabel}: 1, 3–10\` in ${language.name}`)
    .join(', ')}. Omit the line when nothing is closed yet.`,
]

export function parseNotes(text = '') {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function languageLines(languages, subject) {
  if (languages.length === 1) {
    return [
      `- Write ${subject} in ${languages[0].name} (headings, prose, everything). Keep code identifiers, file paths and CLI commands verbatim.`,
    ]
  }
  return [
    `- Write ${subject} once per language, each version after its own marker line:`,
    ...languages.map((language) => `    ${tagLine('lang', language.code)} followed by the whole text in ${language.name}`),
    '- Each marker sits alone on its own line, nothing else on it. Start the output with the first marker.',
    '- All versions report the SAME findings in the SAME order: they are translations of one review, not separate reviews.',
    '- Keep code identifiers, file paths and CLI commands verbatim in every version.',
  ]
}

function standardsContextBlock(standardsContext) {
  if (!standardsContext) return []
  return ['Project standards (CLAUDE.md + linked Confluence pages and Google Docs):', '', standardsContext, '', '---', '']
}

function taskContextBlock(taskContext) {
  if (!taskContext) return []
  return [
    'Use the task requirements below to judge whether the PR actually fulfils them.',
    'Flag missing requirements and acceptance criteria, not just code-level issues.',
    '',
    taskContext,
    '',
    '---',
    '',
  ]
}

export function buildPrompt({ previousBody, standardsContext, taskContext, languages, pr, repo, sha, notes = [] }) {
  if (!previousBody) {
    return [
      ...standardsContextBlock(standardsContext),
      ...taskContextBlock(taskContext),
      `Run \`/review ${pr}\` for repository ${repo}.`,
      `Current commit: ${sha}.`,
      '',
      'Output requirements:',
      ...languageLines(languages, 'the ENTIRE review'),
      '- Output exactly this structure, every marker alone on its own line, nothing else on it:',
      ...initialSkeleton(languages).map((line) => `    ${line}`),
      ...VERDICT_LINES.map((line) => `- ${line}`),
      '- After the verdict line, the SUMMARY lists the findings in one line each: severity, finding number, short title. Under 15 lines.',
      `- ${numberLine(languages)}`,
      `- ${ICON_LINE}`,
      '- Pure markdown. No preamble, no "Here is your review" sentences.',
      '- Sections: Critical, High, Medium, Minor (omit sections with no findings).',
      '- Number findings in one sequence across all sections (1, 2, 3...), later iterations refer to these numbers.',
      '- For each finding: file path, line number when applicable, what is wrong, suggested fix.',
      '- Focus on correctness, security, performance, and project conventions.',
      ...BASE_CONVENTIONS,
      ...notes,
      '- Call out requirements from the task context that the PR does not address.',
    ].join('\n')
  }

  return [
    ...standardsContextBlock(standardsContext),
    ...taskContextBlock(taskContext),
    `Follow-up review on PR #${pr} in ${repo} at commit ${sha}.`,
    '',
    'PREVIOUS REVIEW (your earlier comments on this PR, full markdown):',
    '```markdown',
    previousBody,
    '```',
    '',
    'For THIS iteration:',
    `1. Run \`gh pr diff ${pr}\` to inspect the current diff.`,
    '2. For wiki/Confluence/docs findings, re-check the "Project standards" block above (not only the diff); if Confluence matches the repo, mark ✅ FIXED even when the PR diff is unchanged.',
    '3. In the UPDATE, report a status bullet ONLY for items whose state changed in this commit:',
    '   - ✅ FIXED — short note on what changed',
    '   - 🟡 PARTIAL — partial fix, what is missing',
    '   - 🔁 REOPENED — an earlier fixed item is broken again, under its original number, what broke it',
    `   - ${numberLine(languages)}`,
    '4. An item already marked ✅ FIXED in an earlier section stays fixed: never repeat it. Regressions are the exception — report those as 🔁 REOPENED.',
    '5. List newly introduced issues in the UPDATE under "🆕 New" with file path and line.',
    '6. Keep the UPDATE under 20 lines. Nothing changed and nothing new? Then a single line saying so is the correct UPDATE.',
    '7. Write the SUMMARY: the state of the whole PR at this commit, built from the previous review and this iteration.',
    ...VERDICT_LINES.map((line) => `   - ${line}`),
    '   - One line per finding that is still open, PARTIAL and REOPENED included: severity, finding number, short title, file path.',
    '   - One more line for task requirements from the task context that the PR still does not meet, if any.',
    '   - Nothing open? After the verdict, a single line saying the PR has no open findings.',
    '   - Under 15 lines. Do not re-describe the findings, they are already written in the previous review.',
    ...stateLines(languages).map((line) => `   - ${line}`),
    `   - ${ICON_LINE}`,
    `   - ${numberLine(languages)}`,
    '8. Output exactly this structure, every marker alone on its own line, nothing else on it:',
    ...followUpSkeleton(languages).map((line) => `    ${line}`),
    '   Start the output with the first marker. Never skip the SUMMARY, even when the UPDATE is a single line.',
    '   No comment marker, no top-level title, no headings of your own: the script adds them.',
    '   Keep code identifiers, file paths and CLI commands verbatim.',
    ...(languages.length > 1
      ? ['   All language versions report the SAME findings in the SAME order: they are translations, not separate reviews.']
      : []),
  ].join('\n')
}

function initialSkeleton(languages) {
  const parts = (language) => [
    tagLine('part', 'summary'),
    `SUMMARY in ${language.name}`,
    tagLine('part', 'review'),
    `REVIEW in ${language.name}`,
  ]
  if (languages.length === 1) return parts(languages[0])
  return languages.flatMap((language) => [tagLine('lang', language.code), ...parts(language)])
}

function followUpSkeleton(languages) {
  const parts = (language) => [
    tagLine('part', 'summary'),
    `SUMMARY in ${language.name}`,
    tagLine('part', 'update'),
    `UPDATE in ${language.name}`,
  ]
  if (languages.length === 1) return parts(languages[0])
  return languages.flatMap((language) => [tagLine('lang', language.code), ...parts(language)])
}

export function buildSummaryPrompt({ language, previousBody, update, sha }) {
  return [
    `Write only the summary of a pull request review at commit ${sha}, in ${language.name}.`,
    'Do not run tools, do not re-review the code: use only the two texts below.',
    '',
    'PREVIOUS REVIEW (earlier comments on this PR, full markdown):',
    '```markdown',
    previousBody,
    '```',
    '',
    'THIS ITERATION (findings fixed, partially fixed or new at this commit):',
    '```markdown',
    update,
    '```',
    '',
    'The summary is the state of the whole PR at this commit:',
    ...VERDICT_LINES.map((line) => `- ${line}`),
    '- One line per finding that is still open, PARTIAL and REOPENED included: severity, finding number, short title, file path.',
    '- One more line for task requirements the previous review says the PR does not meet, if any are still unmet.',
    '- Nothing open? After the verdict, a single line saying the PR has no open findings.',
    '- Under 15 lines, pure markdown, no headings, no preamble, no markers.',
    ...stateLines([language]).map((line) => `- ${line}`),
    `- ${ICON_LINE}`,
    `- ${numberLine([language])}`,
    '- Keep code identifiers, file paths and CLI commands verbatim.',
  ].join('\n')
}
