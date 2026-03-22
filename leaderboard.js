import axios from 'axios'
import chalk from 'chalk'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const API_BASE = 'https://api.pinchbench.com'
const REPORTS_DIR = 'reports'
const OUT_FILE = resolve(process.cwd(), REPORTS_DIR, 'LEADERBOARD.json')

const client = axios.create({
  baseURL: API_BASE,
  timeout: 120_000,
  validateStatus: (s) => s >= 200 && s < 300
})

function modelId(entry) {
  const provider = String(entry.provider ?? '').trim()
  const model = String(entry.model ?? '').trim()
  if (!provider || !model) return null
  if (model.includes('/')) return model
  return `${provider}/${model}`
}

async function main() {
  const { data } = await client.get('/api/leaderboard', {
    params: { limit: 200, version: 'latest' }
  })

  const raw = data.leaderboard ?? []
  const models = raw
    .map((entry) => {
      const id = modelId(entry)
      if (!id) return null
      return {
        id,
        average_score_percentage: Number(entry.average_score_percentage),
        best_score_percentage: Number(entry.best_score_percentage),
        submission_count: Number(entry.submission_count)
      }
    })
    .filter(Boolean)
    .sort(
      (a, b) =>
        (b.average_score_percentage || 0) - (a.average_score_percentage || 0)
    )

  const payload = {
    generated_at: new Date().toISOString(),
    benchmark_version: data.benchmark_version ?? null,
    benchmark_versions: data.benchmark_versions ?? [],
    models
  }

  await mkdir(resolve(process.cwd(), REPORTS_DIR), { recursive: true })
  await Bun.write(OUT_FILE, JSON.stringify(payload, null, 2) + '\n')
  console.log(
    chalk.blue(`LEADERBOARD.json written: ${OUT_FILE} (${models.length} models)`)
  )
}

main().catch((e) => {
  console.error(chalk.red(e?.message ?? e))
  process.exit(1)
})
