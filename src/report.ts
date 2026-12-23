import pc from 'picocolors'
import type { BrokenReason, RunRecord, RunSummary, ScoreSummary, TrialRecord } from './types.js'
import type { Comparison, RunComparison } from './compare.js'
import type { JudgeFlip } from './regrade.js'
import type { history } from './history.js'

const pct = (x: number | undefined) => (x === undefined ? '-' : `${Math.round(x * 100)}%`)
const pts = (s: ScoreSummary) =>
  s.score === undefined || s.low === undefined || s.high === undefined
    ? ''
    : s.cases < 2
      ? pc.dim('(one case is too few for a range)')
      : `likely ${pct(s.low)} to ${pct(s.high)}`
const short = (v: unknown, max = 60) => {
  const text = JSON.stringify(v) ?? String(v)
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const runName = (r: { eval: string; variant?: string; label?: string }) =>
  [r.eval, r.variant && `[${r.variant}]`, r.label && `(${r.label})`].filter(Boolean).join(' ')

function scoreLine(s: ScoreSummary): string {
  if (s.score === undefined) return 'no case measured the model'
  return `${pc.bold(pct(s.score))}  ${pts(s)}  ${pc.dim(`over ${plural(s.cases, 'case')}`)}`
}

/** A run's report: score with its range, broken trials, flaky cases, train/test, failures. */
export function formatRun(run: RunRecord, summary: RunSummary, opts: { maxFailures?: number } = {}): string {
  const out: string[] = ['', ` ${pc.bold(runName(run))}`]
  const row = (label: string, text: string) => out.push(`   ${pc.dim(label.padEnd(10))} ${text}`)
  const singleSplit = run.cases.length && run.cases.every((c) => c.split === run.cases[0].split) ? run.cases[0].split : undefined

  if (run.options.gate) {
    const failing = run.cases.filter((c) => c.trials.some((t) => t.status === 'fail'))
    const { broken, total } = summary.trials
    row(
      'Gate',
      failing.length
        ? pc.red(`${plural(failing.length, 'case')} failed`)
        : broken
          ? pc.red(broken === total ? `never checked: all ${plural(broken, 'trial')} broke` : `not checked every time: ${plural(broken, 'trial')} broke`)
          : pc.green('every case passed every trial'),
    )
  } else {
    const label = singleSplit === 'test' ? 'Test' : singleSplit === 'validation' ? 'Validation' : 'Score'
    row(label, scoreLine(summary.all))
  }

  const t = summary.trials
  if (t.broken) {
    const reasons = (Object.entries(t.byReason) as [BrokenReason, number][]).map(([r, n]) => `${n} ${r}`).join(', ')
    row('Broken', `${pc.yellow(`${plural(t.broken, 'trial')} not scored`)}: ${reasons}`)
  } else {
    row('Broken', pc.dim('none'))
  }

  const flakyCount = summary.all.flakyCount ?? summary.all.flaky.length
  if (flakyCount) {
    const ids = summary.all.flaky.slice(0, 5).join(', ') + (summary.all.flaky.length > 5 ? ', ...' : '')
    row('Flaky', `${plural(flakyCount, 'case')} passed some trials and failed others${ids ? `: ${ids}` : ''}`)
  }

  if (!singleSplit) {
    if (summary.train) row('Train', scoreLine(summary.train))
    if (summary.validation) row('Validation', scoreLine(summary.validation))
    if (summary.test) row('Test', scoreLine(summary.test))
  }
  if (run.hypothesis) row('Hypothesis', run.hypothesis)
  if (run.costUsd !== undefined) row('Cost', '$' + run.costUsd)

  // One line per failing case: how many trials failed, and why (distinct reasons).
  const failing = run.cases
    .filter((c) => c.split === 'train')
    .map((c) => ({ c, failed: c.trials.filter((tr) => tr.status === 'fail') }))
    .filter((f) => f.failed.length)
  const hiddenTest = run.cases.filter((c) => c.split === 'test' && c.trials.some((tr) => tr.status === 'fail')).length
  const hiddenValidation = run.cases.filter((c) => c.split === 'validation' && c.trials.some((tr) => tr.status === 'fail')).length
  if (failing.length || hiddenTest || hiddenValidation) {
    out.push(`   ${pc.dim('Failures')}`)
    const max = opts.maxFailures ?? 10
    for (const { c, failed } of failing.slice(0, max)) {
      const reasons = [...new Set(failed.map((tr) => whyFailed(tr, c.expected)))]
      const ran = c.trials.filter((tr) => tr.status !== 'broken').length
      const count = ran > 1 ? pc.dim(` (${failed.length} of ${ran})`) : ''
      out.push(`     ${pc.red('✕')} ${c.id}${count}  ${pc.dim(reasons.slice(0, 2).join(' | ') + (reasons.length > 2 ? ' | ...' : ''))}`)
    }
    if (failing.length > max) out.push(pc.dim(`     ...and ${failing.length - max} more cases`))
    if (hiddenValidation) out.push(pc.dim(`     ${plural(hiddenValidation, 'validation case')} failed. Case details hidden.`))
    if (hiddenTest) out.push(pc.dim(`     ${plural(hiddenTest, 'test case')} failed. Test cases are not shown.`))
  }

  for (const p of summary.problems) out.push(`   ${pc.red('✕')} ${p}`)
  return out.join('\n')
}

// Round only for display. A tiny probability should never be printed as 0%.
const pValue = (p: number) => p < 0.0001 ? '<0.01%' : `${Number((p * 100).toPrecision(3))}%`
const points = (d: number) => {
  const rounded = Number((d * 100).toFixed(2))
  return `${rounded > 0 ? '+' : ''}${rounded}`
}

function comparisonLines(c: Comparison): string[] {
  const r = c.rates
  if (!r.cases) return ['   No matching cases with a score in both runs.']
  const lines = [
    `   ${pct(r.a)} to ${pct(r.b)}  (${points(r.delta!)} percentage points) over ${plural(r.cases, 'paired case')}`,
    `   ${r.improved} improved, ${r.regressed} regressed, ${r.cases - r.improved - r.regressed} unchanged`,
  ]
  if (r.skipped) lines.push(`   ${r.skipped} skipped: missing, changed or unmeasured cases.`)
  if (r.low !== undefined && r.high !== undefined) {
    lines.push(`   Rough 95% interval for the change: ${points(r.low)} to ${points(r.high)} points.`)
  }
  if (r.clustered) {
    lines.push('   Related cases share a group. Use independent groups for statistical inference.')
  } else if (r.repeated) {
    lines.push("   Compared each case's pass rate, counting each case once.")
  } else if (c.disagreements) {
    lines.push(`   Gap ${c.gap > 0 ? '+' : ''}${c.gap} from ${plural(c.disagreements, 'disagreement')}. Two-sided p-value: ${pValue(c.chance)}.`)
    if (c.disagreements < c.needed) lines.push(`   With fewer than ${c.needed} disagreements even a clean sweep cannot clear the cutoff.`)
  }
  return lines
}

function whyFailed(tr: TrialRecord, expected: unknown): string {
  const failed = tr.verdicts.filter((v) => !v.pass)
  let why = failed.map((v) => `${v.grader}${v.reason ? `: ${v.reason}` : ''}`).join('; ')
  // A bare boolean grader says nothing about why, so show what came back.
  if (failed.every((v) => !v.reason) && tr.output !== undefined) {
    why += `  got ${short(tr.output)}${expected !== undefined ? `, expected ${short(expected)}` : ''}`
  }
  return why
}

/** Case-by-case comparison of two runs with the luck check. */
export function formatComparison(cmp: RunComparison): string {
  const out = ['', ` ${pc.bold('Compare')}`, `   A  ${runName(cmp.a)}  ${pc.dim(cmp.a.startedAt)}`, `   B  ${runName(cmp.b)}  ${pc.dim(cmp.b.startedAt)}`, '']
  // Don't mix evidence used to pick a prompt with the final measurement.
  if (cmp.train || cmp.validation || cmp.test) {
    if (cmp.train) out.push('   Train', ...comparisonLines(cmp.train))
    if (cmp.validation) out.push('   Validation', ...comparisonLines(cmp.validation))
    if (cmp.test) out.push('   Test', ...comparisonLines(cmp.test))
  } else {
    out.push(...comparisonLines(cmp.all))
  }
  const { improvedIds, regressedIds } = cmp.all.rates
  for (const [label, ids] of [['Improved', improvedIds], ['Regressed', regressedIds]] as const) {
    if (ids.length) out.push(`   ${label}: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? `, ...${ids.length - 8} more` : ''}`)
  }
  return out.join('\n')
}

export function formatHistory(rows: ReturnType<typeof history>): string {
  return rows.map((r) => {
    const line = [r.startedAt, runName(r), r.split, `${pct(r.score)} over ${r.cases}`]
    if (r.broken) line.push(`${r.broken} broken`)
    if (r.meanTrialMs !== undefined) line.push(`${Math.round(r.meanTrialMs)}ms/trial`)
    if (r.costUsd !== undefined) line.push(`$${r.costUsd}`)
    if (r.hypothesis) line.push(r.hypothesis)
    if (r.change) {
      const c = r.change
      line.push(c.delta === undefined ? 'no comparable cases' :
        `vs ${r.previous}: ${points(c.delta)} points on ${c.cases} paired, ${c.improved} improved, ${c.regressed} regressed, ${c.skipped} skipped`)
      if (r.split === 'test') line.push('If these results guide another change, use fresh test cases.')
    }
    return line.join('  ')
  }).join('\n')
}

export function formatJudgeCheck(result: { checked: number; flips: JudgeFlip[] }): string {
  const out = ['', ` ${pc.bold('Judge consistency')}`, `   ${result.checked} verdicts regraded`]
  if (!result.flips.length) {
    out.push(`   ${pc.green('No verdict changed.')} ${pc.dim('Stable is not the same as right: read a sample of verdicts too.')}`)
    return out.join('\n')
  }
  out.push(`   ${pc.yellow(`${plural(result.flips.length, 'verdict')} changed on identical input:`)}`)
  for (const f of result.flips.slice(0, 20)) {
    out.push(`     ${f.caseId} trial ${f.trial + 1}  ${pc.dim(f.grader)}  ${f.verdicts.map((v) => (v === 'error' ? 'error' : v ? 'pass' : 'fail')).join(' / ')}`)
  }
  out.push(pc.dim('   Each flip points at a line in the judge instructions that two readers could read differently.'))
  return out.join('\n')
}
