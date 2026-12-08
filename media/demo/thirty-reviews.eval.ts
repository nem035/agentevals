// The 30-review run behind the video's "probably a real difference" scene.
// Run: npx agentevals run media/demo/thirty-reviews.eval.ts
import { defineEval, equals } from '@nem035/agentevals'
import { chance } from '../../examples/fake-model.js'
const labels = ['positive', 'negative', 'neutral'] as const
const cases = Array.from({ length: 30 }, (_, i) => ({ id: `msg-${i + 1}`, input: { i }, expected: labels[i % 3] }))
const classify = (accuracy: number) => (input: { i: number }, ctx: { caseId: string; trial: number }) =>
  chance(`${ctx.caseId}/${ctx.trial}/${accuracy}`, accuracy) ? labels[input.i % 3] : 'neutral'
export default defineEval({
  name: 'sort messages',
  cases,
  variants: { 'old prompt': classify(0.6), 'new prompt': classify(0.92) },
  graders: [equals()],
  trials: 3,
})
