import axios from 'axios'
import pLimit from 'p-limit'
import chalk from 'chalk'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const REPORTS_DIR = 'reports'

/** Used when reports/LEADERBOARD.json is missing or invalid */
const FALLBACK_MODELS = ['anthropic/claude-sonnet-4.6']

const API_BASE = 'https://api.pinchbench.com'
/** PinchBench serves breakdown at `/api/submissions/{id}` (plural). `/api/submission/{id}` returns 404. */
const SUBMISSION_DETAIL_PATH = (id) => `/api/submissions/${id}`

const CONCURRENCY = 3
const DELAY_MS = 300

const client = axios.create({
  baseURL: API_BASE,
  timeout: 120_000,
  validateStatus: (s) => s >= 200 && s < 300
})

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** API uses 0–1 for score_percentage */
function pct1(ratio) {
  return (Number(ratio) * 100).toFixed(1)
}

function variancePts(bestRatio, avgRatio) {
  return ((Number(bestRatio) - Number(avgRatio)) * 100).toFixed(1)
}

/** e.g. anthropic/claude-opus-4.6 -> claude-opus-4-6 */
function modelSlugForFilename(modelId) {
  const tail = modelId.includes('/')
    ? modelId.slice(modelId.lastIndexOf('/') + 1)
    : modelId
  return tail.replace(/\./g, '-')
}

/** DD-MM-YYYY (local) */
function dateSlugForFilename(d = new Date()) {
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = String(d.getFullYear())
  return `${dd}-${mm}-${yyyy}`
}

function reportFilenameForModel(modelId, generatedAtDate) {
  return `${modelSlugForFilename(modelId)}--${dateSlugForFilename(generatedAtDate)}.md`
}

function meshReportFilename(generatedAtDate) {
  return `openclaw-llm-bench-mesh--${dateSlugForFilename(generatedAtDate)}.md`
}

function aggregateCategories(submission) {
  const tasks = submission?.tasks ?? []
  const map = new Map()
  for (const t of tasks) {
    const cat = t.frontmatter?.category ?? 'uncategorized'
    const taskName = t.frontmatter?.name ?? t.task_id ?? '?'
    if (!map.has(cat)) {
      map.set(cat, { sumScore: 0, sumMax: 0, names: [] })
    }
    const g = map.get(cat)
    g.sumScore += Number(t.score) || 0
    g.sumMax += Number(t.max_score) || 0
    g.names.push(taskName)
  }
  return [...map.entries()]
    .map(([name, v]) => {
      const pct = v.sumMax > 0 ? pct1(v.sumScore / v.sumMax) : pct1(v.sumScore)
      return {
        name,
        scoreStr: `${pct}%`,
        tasksStr: v.names.join(', ')
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

async function fetchModelSubmissions(modelId) {
  const { data } = await client.get('/api/model-submissions', {
    params: { official: 'true', model: modelId }
  })
  return data
}

async function fetchSubmissionDetail(id) {
  const { data } = await client.get(SUBMISSION_DETAIL_PATH(id))
  return data.submission ?? data
}

async function processModel(modelId) {
  const empty = {
    modelId,
    ok: false,
    runs: 0,
    avgRatio: 0,
    bestRatio: 0,
    variancePtsStr: '0.0',
    submissionRuns: [],
    error: null
  }

  try {
    const data = await fetchModelSubmissions(modelId)
    const submissions = data.submissions ?? []

    if (submissions.length === 0) {
      console.warn(chalk.yellow(`No runs for model ${modelId}; skipping.`))
      return { ...empty, ok: false }
    }

    const n = submissions.length
    const avgRatio = submissions.reduce((a, s) => a + s.score_percentage, 0) / n
    const bestRatio = Math.max(...submissions.map((s) => s.score_percentage))
    const varPts = variancePts(bestRatio, avgRatio)

    const subLimit = pLimit(CONCURRENCY)
    const submissionRuns = await Promise.all(
      submissions.map((s) =>
        subLimit(async () => {
          const detail = await fetchSubmissionDetail(s.id)
          await sleep(DELAY_MS)
          return {
            id: s.id,
            scoreRatio: s.score_percentage,
            categories: aggregateCategories(detail)
          }
        })
      )
    )

    console.log(
      `${chalk.green('✓')} ${modelId} (${n} runs, avg: ${pct1(avgRatio)}%)`
    )

    return {
      modelId,
      ok: true,
      runs: n,
      avgRatio,
      bestRatio,
      variancePtsStr: varPts,
      submissionRuns,
      error: null
    }
  } catch (err) {
    const msg =
      err?.response?.status != null
        ? `HTTP ${err.response.status}`
        : (err?.message ?? String(err))
    console.error(chalk.red(`✗ ${modelId}: ${msg}`))
    return { ...empty, ok: false, error: msg }
  }
}

function appendModelBody(lines, r) {
  lines.push(`model: ${r.modelId}`)
  lines.push(`runs: ${r.runs}`)
  lines.push(`avg: ${pct1(r.avgRatio)}%`)
  lines.push(`best: ${pct1(r.bestRatio)}%`)
  lines.push(`variance_pts: ${r.variancePtsStr}`)
  lines.push('')

  for (const run of r.submissionRuns) {
    lines.push(`submission: ${run.id} score: ${pct1(run.scoreRatio)}%`)
    for (const c of run.categories) {
      lines.push(`  ${c.name}: ${c.scoreStr} (${c.tasksStr})`)
    }
    lines.push('')
  }
}

function buildModelReport(generatedAtIso, r) {
  const lines = []
  lines.push('openclaw-llm-bench-report')
  lines.push(`generated: ${generatedAtIso}`)
  lines.push('')
  appendModelBody(lines, r)
  return lines.join('\n').trimEnd() + '\n'
}

function buildMeshReport(generatedAtIso, okRows) {
  const lines = []
  lines.push('openclaw-llm-bench-report')
  lines.push('mode: mesh')
  lines.push(`generated: ${generatedAtIso}`)
  lines.push('')

  for (let i = 0; i < okRows.length; i++) {
    if (i > 0) {
      lines.push('---')
      lines.push('')
    }
    appendModelBody(lines, okRows[i])
  }

  return lines.join('\n').trimEnd() + '\n'
}

function leaderboardJsonPath() {
  return resolve(process.cwd(), REPORTS_DIR, 'LEADERBOARD.json')
}

async function resolveModels() {
  let models = FALLBACK_MODELS
  try {
    const raw = await Bun.file(leaderboardJsonPath()).text()
    const lb = JSON.parse(raw)
    if (Array.isArray(lb.models) && lb.models.length > 0) {
      const ids = lb.models
        .map((m) => (typeof m === 'string' ? m : m?.id))
        .filter(Boolean)
      if (ids.length > 0) {
        models = ids
        console.log(
          chalk.blue(`Using reports/LEADERBOARD.json (${models.length} models)`)
        )
        return models
      }
    }
  } catch {
    // missing or invalid file
  }
  console.log(
    chalk.yellow(
      `reports/LEADERBOARD.json not found or empty; using fallback (${models.length} model(s))`
    )
  )
  return models
}

async function main() {
  const meshMode = process.argv[2] === 'mesh'

  const models = await resolveModels()

  const limit = pLimit(CONCURRENCY)
  const generatedAtDate = new Date()
  const generatedAt = generatedAtDate.toISOString()

  const rows = await Promise.all(
    models.map((modelId) => limit(() => processModel(modelId)))
  )

  const reportsPath = resolve(process.cwd(), REPORTS_DIR)
  await mkdir(reportsPath, { recursive: true })

  const okRows = rows.filter((r) => r.ok)

  if (meshMode) {
    const name = meshReportFilename(generatedAtDate)
    const outPath = resolve(reportsPath, name)
    const content = buildMeshReport(generatedAt, okRows)
    await Bun.write(outPath, content)
    console.log(chalk.blue(`Mesh report written: ${outPath}`))
  } else {
    for (const r of okRows) {
      const name = reportFilenameForModel(r.modelId, generatedAtDate)
      const outPath = resolve(reportsPath, name)
      const content = buildModelReport(generatedAt, r)
      await Bun.write(outPath, content)
      console.log(chalk.blue(`Report written: ${outPath}`))
    }
  }

  const failed = rows.filter((r) => !r.ok)
  if (failed.length > 0) {
    for (const r of failed) {
      console.warn(
        chalk.yellow(
          `No report file for ${r.modelId}${r.error ? `: ${r.error}` : ''}`
        )
      )
    }
  }
}

main().catch((e) => {
  console.error(chalk.red(e?.message ?? e))
  process.exit(1)
})
