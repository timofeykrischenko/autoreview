#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findComment, writeComment } from './lib/gh-comment.mjs'
import { describeStandards, gatherClaudeStandardsContext, resolveConfig, truncateText } from './lib/jira-context.mjs'
import { resolveTaskContext } from './lib/task-context.mjs'
import { claudeEnv } from './lib/claude-env.mjs'
import { renderInitial, renderUpdate, resolveLanguages, splitInitial, splitTagged, splitUpdate } from './lib/review-comment.mjs'
import { buildPrompt, buildSummaryPrompt, parseNotes } from './lib/review-prompt.mjs'

const CLAUDE_BIN = process.env.CLAUDE_BIN ?? 'claude'
const PERMISSION_MODE = process.env.CLAUDE_PERMISSION_MODE ?? 'dontAsk'
const KEEP_FOLDED_SECTIONS = Number(process.env.KEEP_FOLDED_SECTIONS ?? 2)

const REVIEW_NOTES = parseNotes(process.env.REVIEW_NOTES ?? '')

function claudeArgs() {
  const args = ['--print', '--no-session-persistence']
  if (PERMISSION_MODE) args.push('--permission-mode', PERMISSION_MODE)
  return args
}

const env = (key) => {
  const value = process.env[key]
  if (!value) {
    console.error(`[auto-review] missing required env: ${key}`)
    process.exit(2)
  }
  return value
}

const PR_NUMBER = env('PR_NUMBER')
const REPO = env('REPO')
const HEAD_SHA = env('HEAD_SHA')
const SHORT_SHA = HEAD_SHA.slice(0, 7)
const TIMESTAMP = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
const LANGUAGES = resolveLanguages(process.env.REVIEW_LANGUAGES || 'ru')
const PRIMARY_LANGUAGE = LANGUAGES[0]
const BILINGUAL = LANGUAGES.length > 1

function runClaude(prompt) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-review-'))
  const promptFile = join(dir, 'prompt.txt')
  writeFileSync(promptFile, prompt, 'utf8')
  try {
    const result = spawnSync(CLAUDE_BIN, claudeArgs(), {
      input: readFileSync(promptFile, 'utf8'),
      env: claudeEnv(process.env),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    })
    if (result.error) {
      console.error(`[auto-review] failed to spawn ${CLAUDE_BIN}: ${result.error.message}`)
      process.exit(1)
    }
    if (result.stderr?.trim()) {
      console.error(`[auto-review] claude stderr:\n${truncateText(result.stderr.trim(), 4000)}`)
    }
    if (result.status !== 0) {
      console.error(`[auto-review] claude exited with ${result.status}`)
      process.exit(result.status ?? 1)
    }
    return result.stdout.trim()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function splitByLanguage(output) {
  if (!BILINGUAL) return new Map([[PRIMARY_LANGUAGE.code, output]])
  const reviews = splitTagged(output, 'lang')
  if (reviews.size === 0) {
    console.log(
      `::warning::auto-review: no language markers in the output, posting the whole review as ${PRIMARY_LANGUAGE.name}`
    )
    console.error(`[auto-review] output head:\n${outputHead(output)}`)
    reviews.set(PRIMARY_LANGUAGE.code, output)
  }
  return reviews
}

function outputHead(text) {
  return truncateText(text, 1500)
}

function resolveSummary(language, previousBody, text) {
  const { summary, update } = splitUpdate(text)
  if (summary) return { summary, update }
  console.log(`::warning::auto-review: ${language.code}: no summary in the output, asking Claude for it separately`)
  console.error(`[auto-review] ${language.code} output head:\n${outputHead(text)}`)
  const recovered = runClaude(buildSummaryPrompt({ language, previousBody, update, sha: SHORT_SHA }))
  if (!recovered) console.log(`::warning::auto-review: ${language.code}: summary is still empty, posting the update without it`)
  return { summary: recovered || null, update }
}

function resolveInitialSummary(language, text) {
  const { summary, review } = splitInitial(text)
  if (summary) return { summary, review }
  console.log(`::warning::auto-review: ${language.code}: no summary in the initial review, asking Claude for it separately`)
  const recovered = runClaude(
    buildSummaryPrompt({ language, previousBody: review, update: 'This is the first review: nothing changed yet.', sha: SHORT_SHA })
  )
  if (!recovered) console.log(`::warning::auto-review: ${language.code}: summary is still empty, posting the review without it`)
  return { summary: recovered || null, review }
}

function publish(language, existing, previousBody, text) {
  if (!previousBody) {
    const { summary, review } = resolveInitialSummary(language, text)
    writeComment({
      repo: REPO,
      pr: PR_NUMBER,
      id: existing?.id,
      body: renderInitial(language, { timestamp: TIMESTAMP, sha: SHORT_SHA, summary, review }),
    })
    console.log(
      existing
        ? `[auto-review] ${language.code}: rewrote comment ${existing.id} with the initial review`
        : `[auto-review] ${language.code}: created new comment`
    )
    return
  }

  const { summary, update } = resolveSummary(language, existing?.body ?? previousBody, text)
  const { body, kept, total } = renderUpdate(language, {
    previousBody: existing?.body ?? '',
    timestamp: TIMESTAMP,
    sha: SHORT_SHA,
    summary,
    update,
    keep: KEEP_FOLDED_SECTIONS,
  })
  writeComment({ repo: REPO, pr: PR_NUMBER, id: existing?.id, body })
  console.log(
    existing
      ? `[auto-review] ${language.code}: updated comment ${existing.id} (kept ${kept} of ${total} earlier section(s))`
      : `[auto-review] ${language.code}: created comment with summary and update (no earlier ${language.name} comment)`
  )
}

async function resolveStandardsContext(config) {
  const result = await gatherClaudeStandardsContext({
    config,
    log: (message) => console.error(message),
  })
  if (!result) {
    console.log('[auto-review] standards: CLAUDE.md not found — skipping')
    return null
  }
  console.log(describeStandards(result))
  return result
}

async function main() {
  console.log(`[auto-review] PR #${PR_NUMBER} @ ${SHORT_SHA}, languages: ${LANGUAGES.map((l) => l.code).join(', ')}`)

  const config = resolveConfig()
  const standards = await resolveStandardsContext(config)
  const excludePageIds = new Set(standards?.fetchedPageIds ?? [])
  const taskContext = await resolveTaskContext({
    excludePageIds,
    confluenceSpentChars: standards?.confluenceSpentChars ?? 0,
    log: (message) => console.error(message),
  })
  console.log(`[auto-review] task context: ${taskContext ? 'attached' : 'none'}`)
  const existingComments = new Map(
    LANGUAGES.map((language) => [
      language.code,
      findComment({ repo: REPO, pr: PR_NUMBER, marker: language.marker }),
    ])
  )
  const previousBody = existingComments.get(PRIMARY_LANGUAGE.code)?.body
  const prompt = buildPrompt({
    previousBody,
    standardsContext: standards?.markdown ?? null,
    taskContext,
    languages: LANGUAGES,
    pr: PR_NUMBER,
    repo: REPO,
    sha: SHORT_SHA,
    notes: REVIEW_NOTES,
  })
  console.log(`[auto-review] mode: ${previousBody ? 'update' : 'initial'}`)

  const output = runClaude(prompt)
  if (!output) {
    console.error('[auto-review] claude returned empty output, aborting comment update')
    process.exit(1)
  }

  const reviews = splitByLanguage(output)
  for (const language of LANGUAGES) {
    const text = reviews.get(language.code)
    if (!text) {
      console.log(
        `::warning::auto-review: the ${language.name} version is missing from the output, leaving that comment untouched`
      )
      continue
    }
    publish(language, existingComments.get(language.code), previousBody, text)
  }
}

main().catch((error) => {
  console.error(`[auto-review] fatal: ${error.message}`)
  process.exit(1)
})
