#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs'
import { findComment, writeComment } from './lib/gh-comment.mjs'
import { parseChangedLines } from './lib/changed-lines.mjs'
import { mergeCoverage, parseLcov, resolveSourcePath } from './lib/lcov.mjs'
import { evaluatePatch, formatPercent, renderReport, totalCoverage } from './lib/coverage-report.mjs'

const REPO = process.env.REPO ?? ''
const PR_NUMBER = process.env.PR_NUMBER ?? ''
const BASE_REF = process.env.BASE_REF ?? ''
const THRESHOLD = Number(process.env.COVERAGE_THRESHOLD || 80)
const MARKER = process.env.COMMENT_MARKER || '<!-- coverage-gate v1 -->'
const COMMENT = (process.env.COVERAGE_COMMENT ?? 'true') !== 'false'
const LCOV_FILES = (process.env.LCOV_FILES || 'coverage/lcov.info').split(/\s+/).filter(Boolean)

function stop(message) {
  console.error(`[coverage-gate] ${message}`)
  process.exit(2)
}

function git(args) {
  const result = spawnSync('git', ['-c', 'core.quotePath=false', ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  return result.status === 0 ? result.stdout : null
}

function readCoverage(root) {
  const records = []
  for (const path of LCOV_FILES) {
    if (!existsSync(path)) stop(`coverage report not found: ${path}`)
    const lcovPath = realpathSync(path)
    for (const record of parseLcov(readFileSync(lcovPath, 'utf8'))) {
      const file = resolveSourcePath({ file: record.file, lcovPath, root, exists: existsSync })
      records.push({ file, lines: record.lines })
    }
  }
  return mergeCoverage(records)
}

function changedLines() {
  const shallow = git(['rev-parse', '--is-shallow-repository'])?.trim() === 'true'
  const fetched = git(['fetch', '--no-tags', ...(shallow ? ['--depth=1'] : []), 'origin', BASE_REF])
  const base = fetched === null ? `origin/${BASE_REF}` : 'FETCH_HEAD'
  const from = git(['merge-base', base, 'HEAD'])?.trim() || base
  const diff = git(['diff', '--unified=0', '--no-color', '--no-ext-diff', '--diff-filter=AMR', '-M', from, 'HEAD'])
  if (diff === null) stop(`cannot compare HEAD with ${BASE_REF}`)
  return parseChangedLines(diff)
}

function publish(body) {
  try {
    const existing = findComment({ repo: REPO, pr: PR_NUMBER, marker: MARKER })
    const result = writeComment({ repo: REPO, pr: PR_NUMBER, id: existing?.id, body })
    console.log(`[coverage-gate] comment ${result.action}`)
  } catch (error) {
    console.log(`::warning::coverage-gate: the pull request comment was not written: ${error.message.split('\n')[0]}`)
  }
}

function main() {
  if (!Number.isFinite(THRESHOLD)) stop(`threshold is not a number: ${process.env.COVERAGE_THRESHOLD}`)
  const top = git(['rev-parse', '--show-toplevel'])
  if (!top) stop('not a git repository')
  const root = realpathSync(top.trim())
  const sha = (process.env.HEAD_SHA || git(['rev-parse', 'HEAD']) || '').trim().slice(0, 7)

  const coverage = readCoverage(root)
  const total = totalCoverage(coverage)
  const patch = BASE_REF ? evaluatePatch(coverage, changedLines(), THRESHOLD) : null
  const report = renderReport({ marker: MARKER, sha, baseRef: BASE_REF, threshold: THRESHOLD, patch, total })

  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
  if (process.env.GITHUB_OUTPUT) {
    const outputs = {
      patch: patch && patch.percent !== null ? formatPercent(patch.percent) : '',
      total: total.percent === null ? '' : formatPercent(total.percent),
      passed: patch ? patch.passed : true,
    }
    const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''))
  }
  if (COMMENT && PR_NUMBER && REPO) publish(report)

  if (patch && !patch.passed) {
    console.error(
      `[coverage-gate] changed lines are covered by ${formatPercent(patch.percent)}%, the threshold is ${THRESHOLD}%`
    )
    process.exit(1)
  }
}

try {
  main()
} catch (error) {
  console.error(`[coverage-gate] fatal: ${error.message}`)
  process.exit(2)
}
