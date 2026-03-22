# 🦞 OpenClaw LLM Bench

[![The Claw is The law](https://img.shields.io/badge/%F0%9F%A6%9E-The%20Claw%20is%20The%20law-2ea44f?style=flat-square)](https://github.com/openclaw/openclaw)
[![Bun](https://img.shields.io/badge/Bun-1.3.9-000000?logo=bun)](https://bun.sh)

Bun **CLI** that turns public agent-benchmark data into **Markdown reports** so you can **compare LLMs** before choosing one for **OpenClaw**.

## Prerequisites

- [Bun](https://bun.sh) **1.3.x** or compatible (the badge above matches the version used in development).

## Installation

```bash
bun install
```

## Usage

### 1. Refresh the model list (optional)

Writes `reports/LEADERBOARD.json` with leaderboard models (sorted by average score).

```bash
bun run leaderboard
```

Without that file, the report commands fall back to a minimal default model set.

### 2. Per-model reports

One `.md` file per model under `reports/`, named like `model--DD-MM-YYYY.md`.

```bash
bun run breakdown
```

### 3. Single combined report (mesh)

One file `openclaw-llm-bench-mesh--DD-MM-YYYY.md` in `reports/` containing every model that completed successfully.

```bash
bun run mesh
```

## Outputs

| Path | Description |
|------|-------------|
| `reports/LEADERBOARD.json` | Leaderboard snapshot (`leaderboard` script). |
| `reports/*.md` | Markdown reports from `breakdown` and `mesh`. |

The `reports/` and `node_modules/` directories are listed in `.gitignore`.

## Data

Read-only HTTP to the public leaderboard and submission APIs; no key. URLs are in the source.
