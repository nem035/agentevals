import type { BrokenReason, CaseRecord, CaseSummary, RunRecord, RunSummary, ScoreSummary } from './types.js'
import { scoreRange } from './stats.js'

export function summarizeCase(c: CaseRecord): CaseSummary {
  const ran = c.trials.filter((t) => t.status !== 'broken').length
  const passed = c.trials.filter((t) => t.status === 'pass').length
  return { id: c.id, group: c.group, split: c.split, ran, passed, broken: c.trials.length - ran, passRate: ran ? passed / ran : undefined }
}

export function scoreOf(cases: readonly CaseSummary[]): ScoreSummary {
  const measured = cases.filter((c) => c.passRate !== undefined)
  const flaky = measured.filter((c) => c.passRate! > 0 && c.passRate! < 1)
  const range = scoreRange(
    measured.map((c) => c.passRate as number),
    measured.reduce((n, c) => n + c.ran, 0),
  )
  const groups = measured.flatMap((c) => c.group ? [c.group] : [])
  const clustered = new Set(groups).size < groups.length
  return {
    cases: measured.length,
    score: range?.score,
    low: clustered ? undefined : range?.low,
    high: clustered ? undefined : range?.high,
    flaky: flaky.filter((c) => c.split === 'train').map((c) => c.id),
    flakyCount: flaky.length,
  }
}

/** Scores, broken counts and anything that should fail the run. */
export function summarize(run: RunRecord): RunSummary {
  const cases = run.cases.map(summarizeCase)
  const trials = run.cases.flatMap((c) => c.trials)
  const byReason: Partial<Record<BrokenReason, number>> = {}
  for (const t of trials) if (t.broken) byReason[t.broken] = (byReason[t.broken] ?? 0) + 1
  const broken = trials.filter((t) => t.status === 'broken').length

  const all = scoreOf(cases)
  const splitScore = (split: CaseSummary['split']) => {
    const subset = cases.filter((c) => c.split === split)
    return subset.length ? scoreOf(subset) : undefined
  }

  const problems: string[] = []
  // A gate fails on any broken trial (below), so the share limit only applies to scored evals.
  if (!run.options.gate && trials.length && broken / trials.length > run.options.maxBroken) {
    problems.push(
      `${broken} of ${trials.length} trials broke (limit ${Math.round(run.options.maxBroken * 100)}%). Fix the cause and rerun before comparing scores.`,
    )
  }
  if (run.options.gate) {
    const failing = cases.filter((c) => c.passRate !== undefined && c.passRate < 1)
    if (failing.length) problems.push(`Gate: ${failing.length} case${failing.length === 1 ? '' : 's'} did not pass every trial`)
    // A gate promises the rule held on every trial; a broken trial never checked it.
    if (broken === trials.length) problems.push(`Gate: all ${broken} trials broke, so the rule was never checked`)
    else if (broken) problems.push(`Gate: ${broken} trial${broken === 1 ? '' : 's'} broke, so the rule was not checked every time`)
  }
  if (run.options.minScore !== undefined && all.score !== undefined && all.score < run.options.minScore) {
    problems.push(`Score ${pct(all.score)} is below the minimum ${pct(run.options.minScore)}`)
  }

  return {
    eval: run.eval,
    variant: run.variant,
    trials: {
      total: trials.length,
      passed: trials.filter((t) => t.status === 'pass').length,
      failed: trials.filter((t) => t.status === 'fail').length,
      broken,
      byReason,
    },
    all,
    train: cases.some((c) => c.split !== 'train') ? splitScore('train') : undefined,
    validation: splitScore('validation'),
    test: splitScore('test'),
    problems,
    ok: problems.length === 0,
  }
}

const pct = (x: number) => `${Math.round(x * 100)}%`
