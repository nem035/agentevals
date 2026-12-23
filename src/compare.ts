import { isDeepStrictEqual } from 'node:util'
import type { CaseRecord, RunRecord, Split } from './types.js'
import { luckCheck, majority, type LuckCheck } from './stats.js'
import { summarizeCase } from './summary.js'

/** One vote per case, including pass rates of exactly 50%. All rates are fractions. */
export interface PairedRates {
  cases: number
  skipped: number
  /** Both averages use the same cases. No measured pairs means no estimate. */
  a: number | undefined
  b: number | undefined
  /** Mean change in pass rate from A to B. */
  delta: number | undefined
  /** Approximate 95% interval for the mean change when enough cases vary. */
  low?: number
  high?: number
  improved: number
  regressed: number
  /** Only train cases are named. Counts also include unnamed cases. */
  improvedIds: string[]
  regressedIds: string[]
  repeated: boolean
  /** Shared groups violate the independence assumption of the case-level test. */
  clustered?: boolean
}

export interface Comparison extends LuckCheck {
  /** Train case IDs only run A or B passed, by majority across trials. */
  onlyAIds: string[]
  onlyBIds: string[]
  bothPassed: number
  bothFailed: number
  /** Missing, changed or unmeasured cases, plus tied majorities. */
  skipped: number
  rates: PairedRates
}

export interface RunComparison {
  a: { eval: string; variant?: string; label?: string; startedAt: string }
  b: { eval: string; variant?: string; label?: string; startedAt: string }
  all: Comparison
  train?: Comparison
  validation?: Comparison
  test?: Comparison
}

interface Pair {
  id?: string
  group?: string
  a: number
  b: number
}

interface Group {
  pairs: Pair[]
  skipped: number
  repeated: boolean
}

function add(group: Group, pair: Pair | undefined, repeated: boolean) {
  if (pair) group.pairs.push(pair)
  else group.skipped++
  group.repeated ||= repeated
}

function indexCases(run: RunRecord, side: 'A' | 'B') {
  const cases = new Map<string, CaseRecord>()
  for (const c of run.cases) {
    if (cases.has(c.id)) throw new Error(`Duplicate case id in run ${side}`)
    cases.set(c.id, c)
  }
  return cases
}

function pairCases(a: CaseRecord, b: CaseRecord): Pair | undefined {
  if (a.split !== b.split || a.group !== b.group || !isDeepStrictEqual(a.input, b.input) || !isDeepStrictEqual(a.expected, b.expected)) return
  const rateA = summarizeCase(a).passRate
  const rateB = summarizeCase(b).passRate
  if (rateA === undefined || rateB === undefined) return
  return { id: a.split === 'train' ? a.id : undefined, group: a.group, a: rateA, b: rateB }
}

/** Pair each ID once and report each split represented in a mixed comparison. */
export function compareRuns(a: RunRecord, b: RunRecord, cutoff = 0.05): RunComparison {
  const left = indexCases(a, 'A')
  const right = indexCases(b, 'B')
  const ids = new Set([...right.keys(), ...left.keys()])
  const all: Group = { pairs: [], skipped: 0, repeated: false }
  const splits = new Map<Split, Group>()
  for (const id of ids) {
    const ca = left.get(id)
    const cb = right.get(id)
    const pair = ca && cb && pairCases(ca, cb)
    const repeatA = (ca?.trials.length ?? 0) > 1
    const repeatB = (cb?.trials.length ?? 0) > 1
    add(all, pair, repeatA || repeatB)

    // A moved ID is skipped once overall and once in each affected split.
    for (const split of new Set([ca?.split, cb?.split])) {
      if (!split) continue
      const group = splits.get(split) ?? { pairs: [], skipped: 0, repeated: false }
      add(group, pair, (ca?.split === split && repeatA) || (cb?.split === split && repeatB))
      splits.set(split, group)
    }
  }

  const meta = (r: RunRecord) => ({ eval: r.eval, variant: r.variant, label: r.label, startedAt: r.startedAt })
  const result: RunComparison = { a: meta(a), b: meta(b), all: comparePairs(all, cutoff) }
  if (splits.size > 1) {
    for (const [split, group] of splits) result[split] = comparePairs(group, cutoff)
  }
  return result
}

function comparePairs({ pairs, skipped, repeated }: Group, cutoff: number): Comparison {
  const n = pairs.length
  const rates: PairedRates = {
    cases: n, skipped, repeated,
    a: undefined, b: undefined, delta: undefined,
    improved: 0, regressed: 0, improvedIds: [], regressedIds: [],
  }
  const onlyAIds: string[] = []
  const onlyBIds: string[] = []
  let onlyA = 0
  let onlyB = 0
  let bothPassed = 0
  let bothFailed = 0
  let totalA = 0
  let totalB = 0
  for (const { id, a, b } of pairs) {
    totalA += a
    totalB += b
    if (b > a) {
      rates.improved++
      if (id !== undefined) rates.improvedIds.push(id)
    } else if (a > b) {
      rates.regressed++
      if (id !== undefined) rates.regressedIds.push(id)
    }

    // Only the majority comparison drops a 50/50 split.
    const pa = majority(a)
    const pb = majority(b)
    if (pa === undefined || pb === undefined) skipped++
    else if (pa && pb) bothPassed++
    else if (!pa && !pb) bothFailed++
    else if (pa) {
      onlyA++
      if (id !== undefined) onlyAIds.push(id)
    } else {
      onlyB++
      if (id !== undefined) onlyBIds.push(id)
    }
  }

  if (n) {
    const groups = pairs.flatMap((p) => p.group ? [p.group] : [])
    if (new Set(groups).size < groups.length) rates.clustered = true
    rates.a = totalA / n
    rates.b = totalB / n
    const delta = pairs.reduce((s, p) => s + (p.b - p.a), 0) / n
    rates.delta = delta
    // A normal approximation is unreliable with few pairs or sparse changes.
    const first = pairs[0].b - pairs[0].a
    if (!rates.clustered && n >= 30 && rates.improved + rates.regressed >= 10 && pairs.some((p) => Math.abs(p.b - p.a - first) > Number.EPSILON)) {
      const variance = pairs.reduce((s, p) => s + (p.b - p.a - delta) ** 2, 0) / (n - 1)
      const half = 1.96 * Math.sqrt(variance / n)
      rates.low = Math.max(-1, delta - half)
      rates.high = Math.min(1, delta + half)
    }
  }
  return { ...luckCheck(onlyA, onlyB, cutoff), onlyAIds, onlyBIds, bothPassed, bothFailed, skipped, rates }
}
