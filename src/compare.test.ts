import { describe, expect, it } from 'vitest'
import { compareRuns } from './compare.js'
import type { RunRecord, TrialStatus } from './types.js'

function run(results: Record<string, TrialStatus[]>): RunRecord {
  return {
    version: 1,
    eval: 'e',
    startedAt: new Date().toISOString(),
    durationMs: 0,
    options: { trials: 3, gate: false, timeoutMs: 1000, maxBroken: 0.05 },
    cases: Object.entries(results).map(([id, statuses]) => ({
      id,
      split: 'train',
      input: null,
      trials: statuses.map((status, trial) => ({ trial, status, verdicts: [], durationMs: 0, broken: status === 'broken' ? 'error' : undefined })),
    })),
  }
}

describe('compareRuns', () => {
  it('counts disagreements by each case majority', () => {
    const a = run({ x: ['pass', 'pass', 'fail'], y: ['fail', 'fail', 'pass'], z: ['pass', 'pass', 'pass'], w: ['broken', 'broken', 'broken'] })
    const b = run({ x: ['fail', 'fail', 'pass'], y: ['pass', 'pass', 'pass'], z: ['pass', 'pass', 'pass'], w: ['pass', 'pass', 'pass'] })
    const cmp = compareRuns(a, b).all
    expect(cmp.onlyAIds).toEqual(['x'])
    expect(cmp.onlyBIds).toEqual(['y'])
    expect(cmp.bothPassed).toBe(1)
    expect(cmp.skipped).toBe(1)
    expect(cmp.chance).toBe(1)
  })

  it('weights each case once, including tied majorities and gains within a majority', () => {
    const a = run({ x: ['pass', 'pass', 'fail'], y: ['pass', 'fail'], z: ['pass', 'fail'] })
    const b = run({ y: ['fail'], z: ['fail', 'pass'], x: ['pass'] })
    const cmp = compareRuns(a, b).all
    expect(cmp).toMatchObject({ skipped: 2, bothPassed: 1, disagreements: 0 })
    expect(cmp.rates).toMatchObject({
      cases: 3, skipped: 0, repeated: true, improved: 1, regressed: 1,
      improvedIds: ['x'], regressedIds: ['y'],
    })
    expect(cmp.rates.a).toBeCloseTo(5 / 9)
    expect(cmp.rates.b).toBeCloseTo(1 / 2)
    expect(cmp.rates.delta).toBeCloseTo(-1 / 18)
  })

  it('skips missing or wholly broken cases on either side but keeps measured trials', () => {
    const a = run({ x: ['broken', 'pass'], y: ['broken'], z: ['pass'], left: ['pass'] })
    const b = run({ x: ['fail'], y: ['pass'], z: ['broken'], right: ['pass'] })
    const cmp = compareRuns(a, b).all
    expect(cmp.skipped).toBe(4)
    expect(cmp.rates).toMatchObject({ cases: 1, skipped: 4, a: 1, b: 0, delta: -1, repeated: true })
  })

  it('excludes changed cases but ignores the order of object keys', () => {
    const a = run({ x: ['pass'], y: ['pass'], z: ['pass'] })
    const b = run({ x: ['fail'], y: ['fail'], z: ['fail'] })
    a.cases[0].input = 'different'
    b.cases[1].expected = 'new answer'
    a.cases[2].expected = { day: 3, month: 11 }
    b.cases[2].expected = { month: 11, day: 3 }
    const cmp = compareRuns(a, b).all
    expect(cmp.onlyAIds).toEqual(['z'])
    expect(cmp.rates).toMatchObject({ cases: 1, skipped: 2, regressedIds: ['z'], repeated: false })
  })

  it('reports no estimate when a case moves between splits', () => {
    const a = run({ moved: ['fail', 'fail'] })
    const b = run({ moved: ['pass'] })
    b.cases[0].split = 'test'
    const cmp = compareRuns(a, b)
    expect(cmp.all.rates).toMatchObject({ cases: 0, skipped: 1, a: undefined, b: undefined, delta: undefined })
    expect(cmp.train?.rates).toMatchObject({ cases: 0, skipped: 1, repeated: true })
    expect(cmp.test?.rates).toMatchObject({ cases: 0, skipped: 1, repeated: false })
    expect(JSON.stringify(cmp)).not.toContain('moved')
  })

  it.each(['test', 'validation'] as const)('counts but never names %s cases in a single split', (split) => {
    const a = run({ secret1: ['fail'], secret2: ['pass'] })
    const b = run({ secret1: ['pass'], secret2: ['fail'] })
    for (const c of [...a.cases, ...b.cases]) c.split = split
    const cmp = compareRuns(a, b)
    expect(cmp.all).toMatchObject({ onlyA: 1, onlyB: 1, rates: { improved: 1, regressed: 1 } })
    expect(JSON.stringify(cmp)).not.toContain('secret')
  })

  it('keeps per-split statistics and counts hidden cases in the aggregate luck check', () => {
    const a = run({ visible: ['fail'], secret1: ['fail'], secret2: ['fail'] })
    const b = run({ visible: ['pass'], secret1: ['pass'], secret2: ['pass', 'pass'] })
    for (const r of [a, b]) {
      r.cases[1].split = 'validation'
      r.cases[2].split = 'test'
    }
    const cmp = compareRuns(a, b, 0.3)
    expect(cmp.all).toMatchObject({ onlyB: 3, onlyBIds: ['visible'], chance: 0.25, probablyReal: true })
    expect(cmp.all.rates).toMatchObject({ improved: 3, improvedIds: ['visible'], repeated: true })
    expect(cmp.train?.rates).toMatchObject({ improved: 1, improvedIds: ['visible'], repeated: false })
    expect(cmp.validation?.rates).toMatchObject({ improved: 1, improvedIds: [], repeated: false })
    expect(cmp.test?.rates).toMatchObject({ improved: 1, improvedIds: [], repeated: true })
    expect(JSON.stringify(cmp)).not.toContain('secret')
  })

  it('rejects duplicate IDs in either run', () => {
    const a = run({ x: ['pass'] })
    const b = run({ x: ['fail'] })
    a.cases.push({ ...a.cases[0], split: 'test' })
    expect(() => compareRuns(a, b)).toThrow('Duplicate case id in run A')
    expect(() => compareRuns(b, a)).toThrow('Duplicate case id in run B')
  })

  function ratesFor(n: number, gains: number) {
    const a = run(Object.fromEntries(Array.from({ length: n }, (_, i) => [i, ['fail']])))
    const b = run(Object.fromEntries(Array.from({ length: n }, (_, i) => [i, i < gains ? ['pass', 'fail', 'fail'] : ['fail']])))
    return compareRuns(a, b).all.rates
  }

  it('uses the sample spread of the paired differences, not the number of trials', () => {
    const rates = ratesFor(40, 20)
    // Half the cases gain 1/3, the rest tie. All majorities are unchanged.
    const margin = 1.96 / (6 * Math.sqrt(39))
    expect(rates.delta).toBeCloseTo(1 / 6, 12)
    expect(rates.low).toBeCloseTo(1 / 6 - margin, 12)
    expect(rates.high).toBeCloseTo(1 / 6 + margin, 12)
  })

  it.each([[29, 15], [40, 9], [100, 100]])('omits an unreliable interval with %i pairs and %i gains', (n, gains) => {
    const rates = ratesFor(n, gains)
    expect(rates.low).toBeUndefined()
    expect(rates.high).toBeUndefined()
  })
})
