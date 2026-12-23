import { describe, expect, it } from 'vitest'
import { defineConfig, defineEval, fail } from './define.js'
import { grader } from './graders.js'
import { runEval } from './run.js'
import { splitOf } from './split.js'
import { summarize } from './summary.js'

const isYes = grader('isYes', (out: unknown) => out === 'yes')

describe('runEval', () => {
  it('reports a per-case pass rate instead of "any trial passed"', async () => {
    const def = defineEval({
      name: 'flaky',
      cases: [{ id: 'a', input: null }],
      task: (_i, { trial }) => (trial % 2 === 0 ? 'yes' : 'no'),
      graders: [isYes],
      trials: 4,
    })
    const [run] = await runEval(def)
    const s = summarize(run)
    expect(s.all.score).toBe(0.5)
    expect(s.all.flaky).toEqual(['a'])
    expect(s.trials).toMatchObject({ passed: 2, failed: 2, broken: 0 })
  })

  it('keeps broken trials out of the score and says why they broke', async () => {
    const def = defineEval({
      name: 'broken',
      cases: [
        { id: 'ok', input: 'ok' },
        { id: 'throws', input: 'throws' },
        { id: 'slow', input: 'slow' },
        { id: 'cut', input: 'cut' },
        { id: 'grader-throws', input: 'grader' },
        { id: 'model-fault', input: 'model' },
      ],
      task: async (input: string, { signal }) => {
        if (input === 'throws') throw new Error('missing API key')
        if (input === 'slow') await new Promise((r) => setTimeout(r, 200))
        if (input === 'cut') return { text: 'half an ans', finishReason: 'length', toolCalls: [] }
        if (input === 'model') throw fail('model returned invalid JSON')
        if (signal.aborted) return 'late'
        return input === 'grader' ? 'boom' : 'yes'
      },
      graders: [
        grader('isYes', (out: unknown) => {
          if (out === 'boom') throw new Error('judge API down')
          return out === 'yes'
        }),
      ],
      timeoutMs: 50,
      maxBroken: 1,
    })
    const [run] = await runEval(def)
    const by = Object.fromEntries(run.cases.map((c) => [c.id, c.trials[0]]))
    expect(by.ok.status).toBe('pass')
    expect(by.throws).toMatchObject({ status: 'broken', broken: 'error', error: 'missing API key' })
    expect(by.slow).toMatchObject({ status: 'broken', broken: 'timed out' })
    expect(by.cut).toMatchObject({ status: 'broken', broken: 'cut off' })
    expect(by['grader-throws']).toMatchObject({ status: 'broken', broken: 'grader error' })
    expect(by['model-fault']).toMatchObject({ status: 'fail' })
    const s = summarize(run)
    expect(s.all.cases).toBe(2) // only "ok" and "model-fault" measured the model
    expect(s.all.score).toBe(0.5)
    expect(s.trials.byReason).toEqual({ error: 1, 'timed out': 1, 'cut off': 1, 'grader error': 1 })
  })

  it('fails the run when too many trials break', async () => {
    const def = defineEval({
      name: 'mostly broken',
      cases: [
        { id: 'a', input: 1 },
        { id: 'b', input: 2 },
      ],
      task: (i: number) => {
        if (i === 2) throw new Error('rate limited')
        return 'yes'
      },
      graders: [isYes],
    })
    const s = summarize((await runEval(def))[0])
    expect(s.ok).toBe(false)
    expect(s.problems[0]).toMatch(/1 of 2 trials broke/)
  })

  it('runs each variant on the same cases', async () => {
    const def = defineEval({
      name: 'variants',
      cases: [
        { id: 'a', input: 'yes' },
        { id: 'b', input: 'no' },
      ],
      variants: { old: () => 'no', new: (i: string) => i },
      graders: [isYes],
    })
    const metadata = { hypothesis: 'Echoing the input should improve the score', costUsd: 0.25 }
    const runs = await runEval(def, { ...metadata, trials: 2 })
    expect(runs.map((r) => r.variant)).toEqual(['old', 'new'])
    expect(runs.map((r) => summarize(r).all.score)).toEqual([0, 0.5])
    for (const run of runs) expect(run).toMatchObject(metadata)
  })

  it('splits cases by a stable hash and can run one split', async () => {
    const cases = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, input: 'yes' }))
    const def = defineEval({ name: 'holdout', cases, task: (i: string) => i, graders: [isYes], holdout: 0.3 })
    const [all] = await runEval(def)
    expect(all.cases).toHaveLength(cases.length)
    expect(all.options).not.toHaveProperty('validation')
    expect(all).not.toHaveProperty('costUsd')
    for (const c of all.cases) expect(c.split).toBe(splitOf(c.id, 0.3))
    const [trainOnly] = await runEval(def, { split: 'train' })
    expect(trainOnly.cases.every((c) => c.split === 'train')).toBe(true)
    expect(summarize(all).test).toBeDefined()
  })

  it('defaults to training when validation is configured and keeps threads together', async () => {
    const cases = [
      { id: 'case-1', group: 'a', input: 'yes' },
      { id: 'a', group: 'b', input: 'yes' },
      { id: 'c', group: 'b', input: 'yes' },
      { id: 'email-72', input: 'yes' },
    ]
    const def = defineEval({ name: 'threads', cases, task: () => 'yes', graders: [isYes], holdout: 0.2, validation: 0.2 })
    const [train] = await runEval(def)
    expect(train.options).toMatchObject({ holdout: 0.2, validation: 0.2 })
    expect(train.cases).toMatchObject([{ id: 'case-1', group: 'a', split: 'train' }])
    const [validation] = await runEval(def, { split: 'validation' })
    expect(validation.cases).toMatchObject([
      { id: 'a', group: 'b', split: 'validation' },
      { id: 'c', group: 'b', split: 'validation' },
    ])
    const [test] = await runEval(def, { split: 'test' })
    expect(test.cases).toMatchObject([{ id: 'email-72', split: 'test' }])
    const [all] = await runEval(def, { split: 'all' })
    expect(all.cases).toHaveLength(cases.length)
  })

  it('allows validation alone and returns no cases for absent splits in mixed suites', async () => {
    const def = defineEval({ name: 'mixed', cases: [{ id: 'b', input: 'yes' }], task: () => 'yes', graders: [isYes] })
    const withValidation = { ...def, validation: 0.2 }
    expect((await runEval(withValidation))[0].cases).toEqual([])
    expect((await runEval(withValidation, { split: 'test' }))[0].cases).toEqual([])
    expect((await runEval(def, { split: 'validation' }))[0].cases).toEqual([])
    const [validation] = await runEval(withValidation, { split: 'validation', costUsd: 0 })
    expect(validation).toMatchObject({ costUsd: 0, cases: [{ id: 'b', split: 'validation' }] })
  })

  it('rejects invalid definitions and run options before invoking the task', async () => {
    let calls = 0
    const def = { name: 'bad options', cases: [{ id: 'a', input: 'yes' }], task: () => ++calls, graders: [isYes] }
    const shares = { holdout: 0.5, validation: 0.5 }
    expect(() => defineConfig(shares)).toThrow(/less than 1/)
    expect(() => defineEval({ ...def, ...shares })).toThrow(/less than 1/)
    await expect(runEval({ ...def, ...shares })).rejects.toThrow(/less than 1/)
    await expect(runEval(def, { split: 'typo' as never })).rejects.toThrow(/split/)
    for (const costUsd of [-1, NaN, Infinity]) {
      await expect(runEval(def, { costUsd })).rejects.toThrow(/costUsd/)
    }
    for (const group of [' ', 42 as unknown as string]) {
      await expect(runEval({ ...def, cases: [{ ...def.cases[0], group }] })).rejects.toThrow(/group/)
    }
    expect(calls).toBe(0)
  })

  it('flags gate failures', async () => {
    const def = defineEval({
      name: 'gate',
      cases: [{ id: 'a', input: null }],
      task: (_i, { trial }) => (trial === 0 ? 'yes' : 'no'),
      graders: [isYes],
      trials: 2,
      gate: true,
    })
    const s = summarize((await runEval(def))[0])
    expect(s.ok).toBe(false)
    expect(s.problems[0]).toMatch(/Gate/)
  })
})
