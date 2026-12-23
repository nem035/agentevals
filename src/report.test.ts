import { describe, expect, it } from 'vitest'
import { defineEval } from './define.js'
import { grader } from './graders.js'
import { readFileSync } from 'node:fs'
import { compareRuns } from './compare.js'
import { formatComparison, formatRun } from './report.js'
import { runEval } from './run.js'
import { summarize } from './summary.js'

const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '')

describe('formatRun', () => {
  it('shows the range, groups failures by case, and hides test cases', async () => {
    const cases = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, input: i, expected: 'even' }))
    const def = defineEval({
      name: 'parity',
      cases,
      task: (i: number) => (i % 2 ? 'odd' : 'even'),
      graders: [grader('isEven', (o: string, c) => o === c.expected)],
      trials: 2,
      holdout: 0.3,
    })
    const [run] = await runEval(def)
    const text = plain(formatRun(run, summarize(run)))
    expect(text).toMatch(/Score\s+50%\s+likely \d+% to \d+%\s+over 30 cases/)
    expect(text).toMatch(/✕ c1 \(2 of 2\)\s+isEven\s+got "odd", expected "even"/)
    const testFailing = run.cases.filter((c) => c.split === 'test' && c.trials.some((t) => t.status === 'fail'))
    for (const c of testFailing) expect(text).not.toMatch(new RegExp(`✕ ${c.id} `))
    expect(text).toMatch(/test cases? failed\. Test cases are not shown/)
  })
})

describe('formatComparison', () => {
  it('does not present many messages from one conversation as independent evidence', async () => {
    const [a, b] = await runEval(defineEval({
      name: 'replies', cases: Array.from({ length: 40 }, (_, i) => ({ id: String(i), group: 'one-thread', input: i })),
      variants: { old: () => false, next: (i: number) => i < 30 },
      graders: [grader('ok', (v: boolean) => v)],
    }))
    const cmp = compareRuns(a, b)
    expect(summarize(b).all.low).toBeUndefined()
    expect(cmp.all.rates).toMatchObject({ clustered: true, improved: 30 })
    expect(cmp.all.rates.low).toBeUndefined()
    expect(formatComparison(cmp)).not.toContain('p-value')
  })

  it('uses the score, not a majority vote, on the saved three-trial runs', () => {
    const load = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.run.json`, import.meta.url), 'utf8'))
    const a = load('review-sentiment--zero-shot-prompt')
    const b = load('review-sentiment--prompt-with-examples')
    const text = plain(formatComparison(compareRuns(a, b)))
    expect(text).toContain('81% to 92%  (+11.11 percentage points)')
    expect(text).toContain('4 improved, 1 regressed, 7 unchanged')
    expect(text).toContain('Regressed: review-5')
    expect(text).not.toContain('p-value')
  })

  it.each(['test', 'validation'] as const)('keeps %s identities out of reports, including flaky cases and JSON', async (split) => {
    const def = defineEval({
      name: 'dates', trials: 3, cases: [{ id: 'secret-id', input: 1 }],
      variants: { baseline: (_, { trial }) => trial !== 0, candidate: () => true },
      graders: [grader('ok', (v: boolean) => v)],
    })
    const [a, b] = await runEval(def)
    a.cases[0].split = b.cases[0].split = split
    const s = summarize(a)
    expect(s.all.flakyCount).toBe(1)
    const cmp = compareRuns(a, b)
    const text = plain(formatComparison(cmp))
    expect(text).toContain('67% to 100%')
    expect(text).toContain('1 improved')
    expect(text).not.toContain('agree on every')
    expect(text + formatRun(a, s) + JSON.stringify({ s, cmp })).not.toContain('secret-id')
  })

  it('explains the resolution of a small binary comparison without a verdict', async () => {
    const [a, b] = await runEval(defineEval({
      name: 'dates', cases: [{ id: 'one', input: 1 }],
      variants: { old: () => false, next: () => true },
      graders: [grader('ok', (v: boolean) => v)],
    }))
    const text = plain(formatComparison(compareRuns(a, b)))
    expect(text).toContain('Gap +1 from 1 disagreement. Two-sided p-value: 100%')
    expect(text).toContain('fewer than 6 disagreements')
    expect(text).not.toContain('Probably')
  })
})
