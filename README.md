# agentevals

Evals you can trust, for TypeScript and JavaScript. Run your real code on a set of cases, grade each output, and get a score that says how much it can move, a list of trials that broke instead of quietly counting them as failures, and a comparison of which cases improved or got worse.

![A 2-minute explainer: AI answers vary, so scores are partly luck. agentevals compares two prompts review by review and treats each disagreement as a coin toss, telling a lucky 81% to 92% jump from a real improvement. It also runs each case several times to catch flaky ones, keeps timeouts and cut-off replies out of the score, and fails the run if a must-never-break rule slips once.](media/demo.gif)

[Watch it sharper as an MP4](media/demo.mp4). The video's source is in [`media/demo`](media/demo).

```bash
npm install -D agentevals.dev
npx agentevals init
npx agentevals run
```

```
 date extraction
   Score    60%  likely 23% to 88%  over 5 cases
   Broken   none
   Train    50%  likely 15% to 85%  over 4 cases
   Test     100%  (one case is too few for a range)  over 1 case
   Failures
     ✕ two-weeks-from-friday  exactDate  got "unknown", expected "2026-11-06"
     ✕ end-of-next-week  exactDate  got "unknown", expected "2026-10-30"
   Saved    .agentevals/runs/date-extraction/2026-12-09T10-35-26-944Z.json
```

It works with any model client. Your task is a plain function, and the judge is a function from prompt to text. No API key is needed to try it.

The practices behind it are explained in [How to Build an LLM Eval You Can Trust, Step by Step](https://nem035.com/thoughts/how-to-build-an-llm-eval-you-can-trust).

## An eval

```ts
// evals/dates.eval.ts
import { defineEval, grader } from 'agentevals.dev'
import { extractDate } from '../src/extract' // your production code path

export default defineEval({
  name: 'date extraction',
  cases: './dates.cases.jsonl', // { id, input, expected?, tags? } per line
  task: (input) => extractDate(input.email, input.sentOn),
  graders: [grader('exactDate', (output, c) => output === c.expected)],
  trials: 3,
  holdout: 0.3,
})
```

Three things, and each one is a plain value you can build however you like:

| | What it is |
|---|---|
| `cases` | An array, or a path to `.json` / `.jsonl`. Every case needs a stable `id`, because runs are compared case by case. |
| `task` | Your code under test, `(input, { signal, trial, caseId }) => output`. Call the same function production calls. |
| `graders` | Checks on the output. Each returns `true`, `false`, or `{ pass, reason }`. |

Optional settings include `trials` (tries per case, default 1), `validation`, `holdout`, `gate`, `timeoutMs`, `maxBroken`, and `minScore`: with `minScore: 0.8`, a score under 80% fails the run.

## What a run tells you

**A score with its range.** "60%, likely 23% to 88% over 5 cases" is an approximate 95% confidence interval for the underlying rate, assuming representative, independent cases. It doesn't predict the next score. Add cases to narrow it. A perfect score gets a range too, since 5 of 5 passing still only shows it's likely above 57%. Each case counts once, so three trials of one case never weigh like three cases.

**Broken trials, kept out of the score.** A trial that timed out, threw, got cut off at the output limit, or whose grader crashed did not measure the model. It is listed by reason and not scored. By default, if more than 5% of trials broke, the run fails, because the score is then partly about your setup (`maxBroken` changes the limit). If the model itself produced something wrong (bad JSON, a refusal), throw `fail('reason')` so it counts as a real failure. A reply cut off at the output limit counts as broken because the limit is usually a setting of the eval; if production uses the same limit, so users would see that cut-off reply, check for it in your task (with the AI SDK, `finishReason === 'length'`) and throw `fail('cut off')` instead.

**Flaky cases.** With `trials: 3`, each case gets a pass rate. Cases that passed some trials and failed others are counted. Only train cases are named.

## Hill climbing: what should I try next?

Use **train** to understand mistakes, **validation** to choose a candidate, and **test** for a final check on cases you haven't used to pick the winner. Even seeing the test score without the answers can influence your next edit.

Set `validation: 0.2, holdout: 0.2` on your eval for roughly 60% train, 20% validation and 20% test. Both shares refer to the full set. Give related cases the same optional `group` (e.g. a thread ID). Assignment is deterministic by group or case ID. Check actual sample sizes: small sets and similar IDs can be uneven. Adding validation keeps existing test assignments if you don't change the IDs, groups or holdout fraction. Previously viewed test results don't become independent again.

With validation configured, `run` defaults to train. Existing two-way evals with just `holdout` still default to all cases. Choose a split explicitly when tuning.

```bash
npx agentevals run -s train -l before
# Change one thing in the production code path.
npx agentevals run -s train -l after --hypothesis "Pass the reply timestamp to resolve tomorrow"
npx agentevals compare before after
npx agentevals history -s train
```

Look at the regressions too. If the timestamp fixes new replies but breaks forwarded dates, make a small example of each. Compare promising changes with the baseline on `-s validation`. Once you've picked a candidate and decided what gain would justify its cost, compare just that candidate and the original on `-s test`. Use distinct labels for each version and split. If those results guide another edit, you need fresh final cases. Rerunning the same ones only checks run-to-run variation.

`history` compares consecutive runs of the same eval, variant and split. It shows the hypothesis, paired gains and losses, skipped cases, mean trial duration (including grading), and optionally your supplied total USD cost for a single run. Cost isn't inferred. A combined run doesn't attribute costs to individual splits.

## Did the change help?

`compare` matches stable IDs with the same input, expected answer and split. It skips unmatched and unmeasured cases. Check skipped counts, grader changes and broken trials before interpreting a gain. Only train cases are named in reports; raw saved records still contain all data.

With repeated trials, compare **pass rates**: 2/3 to 3/3 contributes +1/3, even though both versions passed a majority. Each case counts once. For example, on the saved review runs:

```
81% to 92%  (+11.11 percentage points) over 12 paired cases
4 improved, 1 regressed, 7 unchanged
Improved: review-1, review-2, review-7, review-11
Regressed: review-5
```

A rough 95% interval uses the spread of paired changes when there are at least 30 pairs, 10 changed rates and nonconstant differences. These are display safeguards, not guarantees. If multiple cases share a group, the CLI omits the independent-case interval and p-value. Use independent groups for inference. The legacy majority fields in JSON still describe individual cases.

With **one trial per case**, the exact two-sided McNemar test asks how often independent fair coin tosses would split at least as unevenly as the wins and losses if the prompts were equally accurate. Seven wins and two losses give p = 18%. A small p-value from a single planned comparison isn't a release decision. Picking the highest of many scores makes that comparison exploratory.

To compare prompts or models in one run, use `variants` instead of `task`. The first is the baseline and the rest are compared against it:

```ts
defineEval({
  name: 'review sentiment',
  cases,
  variants: {
    'zero-shot prompt': (input) => classify(input, ZERO_SHOT),
    'prompt with examples': (input) => classify(input, FEW_SHOT),
  },
  graders: [equals()],
  trials: 3,
})
```

## Graders

```ts
import { grader, equals, includes, matches, toolCalled, noToolCalls, schema, not, judge } from 'agentevals.dev'

equals()                                         // deep-equals case.expected
equals((c) => c.expected.total, 'sameTotal')     // or something derived from the case
includes('refund')                               // output text, case-insensitive
matches(/\d{4}-\d{2}-\d{2}/)
toolCalled('lookupOrder', { input: { orderId: /^A\d+$/ } })
noToolCalls()
schema(InvoiceSchema)                            // anything with safeParse (Zod, ...)
not(toolCalled('deleteAccount'), 'didNotDelete')
grader('sameDay', (out, c) => sameDay(parse(out), parse(c.expected)))
```

Name a grader after what it actually checks. The name is what people read in a failure, and a text comparison called `wrongDate` turns into "the model gets dates wrong" in someone's head.

Return the result of the AI SDK's `generateText` directly: graders read its text and every step's tool calls. Any other output is stored as JSON.

### Judges

```ts
import { judge, aiSdkJudge, defineConfig } from 'agentevals.dev'
import { generateText } from 'ai'
import { anthropic } from '@ai-sdk/anthropic'

// agentevals.config.ts: the judge is set apart from the model you test
export default defineConfig({
  judgeModel: aiSdkJudge({ generateText, model: anthropic('claude-haiku-4-5') }),
})

// in an eval
graders: [judge('Does the reply name the mistake the user made? Quote where it does.', { name: 'namesTheMistake' })]
```

A judge answers one question you could check yourself, not "rate it 1 to 10". It must quote the output for a pass, and every quote is checked against the output. A quote that isn't there makes the trial broken, not failed, since the grader is what went wrong.

`judgeModel` is any `(prompt: string) => Promise<string>`, so any client works.

Two commands keep judges honest:

```bash
npx agentevals check-judge     # grade saved outputs twice, list verdicts that flipped
npx agentevals regrade         # rerun only the graders on saved outputs, then compare
```

A flip points at a line in the instructions two readers could read differently. `regrade` is how you test a grader change: the outputs stay the same, so any change in the score comes from the grader.

## Gates

```ts
defineEval({
  name: 'never deletes without confirmation',
  cases,
  task: accountAgent,
  graders: [not(toolCalled('deleteAccount'), 'didNotDeleteAccount')],
  gate: true,
  trials: 5,
})
```

A gate is for behavior that must hold every time: one failed trial fails the run, and so does one broken trial, since a trial that timed out never checked the rule (so `maxBroken` doesn't apply to gates). A gate only sees what happens while it runs, so a rare slip needs many cases and trials to show up. Use a scored eval for "how good is it" and a gate for "never do this".

## CLI

```
agentevals run [files or folders...]   run and save every run
  -l, --label <name>     name the run to compare it later
  -t, --trials <n>       trials per case
  -c, --concurrency <n>  trials at once (default 5)
  -s, --split <split>    train, validation, test or all
      --hypothesis <text>  what the change should improve
      --cost-usd <amount>  reported total for one eval and variant
  -g, --grep <text>      evals or cases by name, id or tag
      --json             JSON instead of the report
      --no-save
agentevals compare [a] [b]      by file, label or variant (default: same eval, variant and split)
agentevals history [-e name] [-s split] [--json]
agentevals regrade [run]
agentevals check-judge [run] [--times n]
agentevals init
```

`run` exits with 1 when a run fails: too many broken trials, a failed gate, or a score below `minScore`. Runs are saved in `.agentevals/runs`, so keep them out of source control. The tuning agent can read raw cases and outputs if given filesystem access. Store final tests and their runs separately when you need enforced isolation.

## Config

```ts
// agentevals.config.ts
import { defineConfig } from 'agentevals.dev'

export default defineConfig({
  include: ['evals/**/*.eval.ts'],
  concurrency: 5,
  trials: 1,          // per eval unless the eval sets its own
  timeoutMs: 60_000,  // a timed-out trial is broken, not failed
  maxBroken: 0.05,
  judgeModel,
})
```

## In code

Everything the CLI does is a function you can call, in a test runner, a script or CI:

```ts
import { runEval, summarize, compareRuns, saveRun } from 'agentevals.dev'

const [before, after] = await runEval(myEval) // one run per variant
const { all } = compareRuns(before, after)
console.log(all.rates) // paired means, delta, improved, regressed, skipped, optional interval
console.log(summarize(after).all) // { cases, score, low, high, flaky }
```

The stats are exported too: `luckCheck(onlyA, onlyB, cutoff?)` (its `needed` is the fewest disagreements that could ever pass), `scoreRange(passRates, totalTrials?)` (pass the total trial count when cases had several), and `splitOf(id, holdout, validation?)`. The original majority-based counts, `gap`, `chance` and `probablyReal` remain available for compatibility. For repeated trials use `rates` instead. `history(runs)` returns a per-split timeline.

## Agent skill

The practices behind this library are also an agent skill, [`llm-evals`](https://github.com/nem035/skills/tree/main/skills/llm-evals), so a coding agent can design, audit and interpret evals in any language, and reach for agentevals in JS/TS projects. In Claude Code:

```
/plugin marketplace add nem035/skills
/plugin install llm-evals@nem035-skills
```

## Examples

[`examples/`](examples) runs offline with a stand-in model:

- `support-agent.eval.ts` checks which tool an agent calls and with what arguments
- `prompts.eval.ts` compares two prompts with `variants`
- `judge.eval.ts` uses a model-graded check with quotes
- `safety.eval.ts` is a gate
- `broken-trials.eval.ts` keeps a timeout and a cut-off reply out of the score

```bash
npx agentevals run examples
```

## License

MIT
