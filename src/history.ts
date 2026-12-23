import { compareRuns } from './compare.js'
import { summarize } from './summary.js'
import type { RunRecord, Split } from './types.js'

/** Separate timelines for each eval, variant and split. Never rank by the highest score. */
export function history(runs: readonly RunRecord[]) {
  const previous = new Map<string, RunRecord>()
  return [...runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt)).flatMap((run) => {
    const splits = new Set(run.cases.map((c) => c.split))
    return [...splits].map((split: Split) => {
      const current = { ...run, cases: run.cases.filter((c) => c.split === split) }
      const key = JSON.stringify([run.eval, run.variant, split])
      const prior = previous.get(key)
      previous.set(key, current)
      const { all, trials } = summarize(current)
      const rates = prior && compareRuns(prior, current).all.rates
      const elapsed = current.cases.flatMap((c) => c.trials.map((t) => t.durationMs))
      return {
        eval: run.eval, variant: run.variant, label: run.label, startedAt: run.startedAt, split,
        hypothesis: run.hypothesis, score: all.score, cases: all.cases, broken: trials.broken,
        meanTrialMs: elapsed.length ? elapsed.reduce((s, t) => s + t, 0) / elapsed.length : undefined,
        // Never attribute the full cost of a combined run to just one of its splits.
        costUsd: splits.size === 1 ? run.costUsd : undefined,
        previous: prior?.label ?? prior?.startedAt,
        change: rates && {
          cases: rates.cases, skipped: rates.skipped, delta: rates.delta,
          improved: rates.improved, regressed: rates.regressed,
        },
      }
    })
  })
}
