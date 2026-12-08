// Broken trials: a ticket router behind a flaky network. A trial that times out or gets cut
// off never measured the model, so agentevals lists it by reason and leaves it out of the score.
import { defineEval, grader, textOf } from '@nem035/agentevals'
import { chance, sdkResult } from './fake-model.js'

type Input = { ticket: string }
type Team = 'billing' | 'shipping' | 'account'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// In a real project this calls your model. Here the network sometimes hangs, and one reply runs
// into the output limit (`finishReason: 'length'`), the way a real client would report it.
async function routeTicket({ ticket }: Input, { trial, caseId }: { trial: number; caseId: string }) {
  if (caseId === 'late-delivery' && trial === 1) await sleep(1_000) // the network hangs
  if (caseId === 'card-declined' && trial === 2) return { ...sdkResult('billing because the customer mentions that'), finishReason: 'length' }
  const team: Team = /refund|charge|card|invoice/i.test(ticket) ? 'billing' : /package|deliver|tracking/i.test(ticket) ? 'shipping' : 'account'
  // The model is right most of the time, and wrong on a few trials.
  return sdkResult(chance(`${caseId}:${trial}`, 0.1) ? 'account' : team)
}

export default defineEval<Input, unknown, Team>({
  name: 'ticket routing',
  cases: [
    { id: 'refund', input: { ticket: 'I want a refund for my last order' }, expected: 'billing' },
    { id: 'double-charge', input: { ticket: 'You charged me twice this month' }, expected: 'billing' },
    { id: 'card-declined', input: { ticket: 'My card keeps getting declined' }, expected: 'billing' },
    { id: 'invoice', input: { ticket: 'Can you resend my invoice?' }, expected: 'billing' },
    { id: 'late-delivery', input: { ticket: 'My package is a week late' }, expected: 'shipping' },
    { id: 'tracking', input: { ticket: 'The tracking link does not work' }, expected: 'shipping' },
    { id: 'wrong-address', input: { ticket: 'It was delivered to the wrong address' }, expected: 'shipping' },
    { id: 'password', input: { ticket: 'I forgot my password' }, expected: 'account' },
    { id: 'email-change', input: { ticket: 'How do I change my email?' }, expected: 'account' },
    { id: 'delete-account', input: { ticket: 'Please close my account' }, expected: 'account' },
  ],
  task: routeTicket,
  graders: [
    grader('sameTeam', (output, c) => {
      const team = textOf(output)
      return team === c.expected || { pass: false, reason: `expected "${c.expected}", got "${team}"` }
    }),
  ],
  trials: 3,
  timeoutMs: 300,
  maxBroken: 0.1, // 2 of 30 trials break here; the default (5%) would fail the run
})
