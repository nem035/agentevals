import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { summarize } from './summary.js'
import type { RunRecord } from './types.js'

// A real saved run of examples/broken-trials.eval.ts: 10 cases x 3 trials, 1 timed out, 1 cut off.
const ticketRouting = (): RunRecord => JSON.parse(readFileSync(new URL('./fixtures/ticket-routing.run.json', import.meta.url), 'utf8'))

describe('summarize', () => {
  it('scores a real run with broken trials left out', () => {
    const s = summarize(ticketRouting())
    expect(s.trials).toMatchObject({ total: 30, broken: 2, failed: 1 })
    expect(s.all.score).toBeCloseTo(0.95)
    expect(s.all.low).toBeLessThan(0.95)
    expect(s.ok).toBe(true) // the example allows 10% broken
  })

  it('fails a gate when trials broke, even if nothing failed', () => {
    const run = ticketRouting()
    run.options.gate = true
    // Keep only the broken trials as non-passes, so the gate's sole problem is what never ran.
    for (const c of run.cases) for (const t of c.trials) if (t.status === 'fail') t.status = 'pass'
    const s = summarize(run)
    expect(s.ok).toBe(false)
    expect(s.problems).toEqual(['Gate: 2 trials broke, so the rule was not checked every time'])
  })

  it('says a gate was never checked when every trial broke, without a second broken-limit line', () => {
    const run = ticketRouting()
    run.options.gate = true
    for (const c of run.cases) for (const t of c.trials) Object.assign(t, { status: 'broken', broken: 'timed out' })
    expect(summarize(run).problems).toEqual(['Gate: all 30 trials broke, so the rule was never checked'])
  })
})
