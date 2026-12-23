import { describe, expect, it } from 'vitest'
import { history } from './history.js'
import { formatHistory } from './report.js'
import type { RunRecord, Split } from './types.js'

function run(seq: number, split: Split, pass: boolean, variant?: string): RunRecord {
  return {
    version: 1, eval: 'dates', variant, label: 'round-' + seq, startedAt: new Date(seq).toISOString(),
    durationMs: 42, costUsd: 0, hypothesis: 'Include the timestamp',
    options: { trials: 1, gate: false, maxBroken: 0.05, timeoutMs: 5000 },
    cases: [{
      split, id: 'hidden-case', input: 4, trials: [{ trial: 0, status: pass ? 'pass' : 'fail', durationMs: 18, verdicts: [] }],
    }],
  }
}

describe('experiment history', () => {
  it('pairs chronological rounds within a split and variant, including old records', () => {
    const first = run(1, 'validation', false)
    delete first.hypothesis
    delete first.costUsd
    const rows = history([run(4, 'validation', true), run(2, 'train', true), run(3, 'validation', true, 'other'), first])
    expect(rows.slice(0, 3).every((r) => !r.change)).toBe(true)
    expect(rows[3]).toMatchObject({
      previous: 'round-1', meanTrialMs: 18, costUsd: 0, hypothesis: 'Include the timestamp',
      change: { cases: 1, delta: 1, improved: 1, regressed: 0, skipped: 0 },
    })
    expect(JSON.stringify(rows) + formatHistory(rows)).not.toContain('hidden-case')
    expect(formatHistory(rows)).toContain('18ms/trial  $0')
  })

  it('keeps test results separate and does not double-count the cost of a combined run', () => {
    const both = run(1, 'train', false)
    both.cases.push({ ...run(1, 'test', true).cases[0], id: 'held-out' })
    const rows = history([both])
    expect(rows.map((r) => [r.split, r.score, r.costUsd])).toEqual([['train', 0, undefined], ['test', 1, undefined]])
  })
})
