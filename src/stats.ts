/**
 * The two pieces of statistics agentevals uses, both small enough to read.
 */

export interface LuckCheck {
  onlyA: number
  onlyB: number
  /** Cases where the two runs disagree. */
  disagreements: number
  /** onlyB - onlyA: always equals B's total minus A's total on these cases. */
  gap: number
  /** Chance that fair coin tosses split at least this lopsided, either way (exact McNemar test). */
  chance: number
  /** chance < cutoff (default 0.05). */
  probablyReal: boolean
  /** The fewest disagreements that could ever pass: even a clean sweep of fewer is within chance. */
  needed: number
}

/**
 * If nothing changed between two runs, each case they disagree on is a fair
 * coin toss between them. This adds up the chance of every split at least as
 * lopsided as the one observed.
 */
export function luckCheck(onlyA: number, onlyB: number, cutoff = 0.05): LuckCheck {
  if (!(cutoff > 0 && cutoff < 1)) throw new RangeError(`cutoff must be between 0 and 1, got ${cutoff}`)
  if (!Number.isSafeInteger(onlyA) || !Number.isSafeInteger(onlyB) || onlyA < 0 || onlyB < 0) {
    throw new RangeError('onlyA and onlyB must be non-negative safe integers')
  }
  const n = onlyA + onlyB
  if (!Number.isSafeInteger(n)) throw new RangeError('Total disagreements must be a safe integer')
  const chance = twoSidedChance(n, Math.min(onlyA, onlyB))
  // A clean sweep of k disagreements happens by chance 2 * 0.5^k of the time (either side),
  // so the fewest that can pass is the smallest k with 2^(1-k) < cutoff.
  const needed = Math.floor(1 - Math.log2(cutoff)) + 1
  return { onlyA, onlyB, disagreements: n, gap: onlyB - onlyA, chance, probablyReal: chance < cutoff, needed }
}

function twoSidedChance(n: number, smaller: number): number {
  const middle = Math.floor(n / 2)
  if (smaller === middle) return 1 // a tie, or as close to a tie as an odd count allows
  if (smaller === 0) return 2 ** (1 - n)

  // Starting at P(0) = 2^-n loses the entire distribution at n >= 1075.
  // Instead give the middle split weight 1 and walk down to 0. By symmetry
  // the two-sided probability is the lower tail divided by half the mass.
  let weight = 1
  let halfMass = n % 2 === 0 ? 0.5 : 1 // share a single central split between the two halves
  let tail = 0
  for (let k = middle; k > 0; k--) {
    weight *= k / (n - k + 1) // P(k - 1) / P(k)
    if (weight === 0) break
    halfMass += weight
    if (k - 1 <= smaller) {
      if (tail + weight === tail) break
      tail += weight
    }
  }
  return tail / halfMass
}

export interface ScoreRange {
  score: number
  low: number
  high: number
}

/**
 * Mean of per-case pass rates with a 95% range over cases, so a case run ten
 * times still counts once.
 *
 * The range is a Wilson interval, which stays honest at the edges: 5 of 5
 * cases passing gives 57% to 100%, not "100% give or take 0". With one trial
 * per case it is the textbook Wilson interval. With several, the pass rates
 * are fractions, so the interval uses an effective number of cases from how
 * much the rates actually vary, between the case count and the total trial
 * count (`trials`), and the 1.96 multiplier becomes Student's t with n - 1
 * degrees of freedom, since that spread was estimated from only n cases.
 *
 * When every case scores the same (all pass, all fail), the spread between
 * cases is unknown, so the range counts cases only. That is deliberately
 * cautious: rare hard cases missing from a small set are the usual reason a
 * run looks perfect. A side effect is that a perfect run can get a lower floor
 * than the same run with one slip.
 *
 * Simulated coverage is about 95%, dipping to the high 80s only where the
 * Wilson interval itself does: a true rate near 0% or 100% with few cases.
 */
export function scoreRange(passRatePerCase: readonly number[], trials = passRatePerCase.length): ScoreRange | undefined {
  const n = passRatePerCase.length
  if (n === 0) return undefined
  const score = passRatePerCase.reduce((s, x) => s + x, 0) / n
  if (n < 2) return { score, low: score, high: score }
  const variance = passRatePerCase.reduce((s, x) => s + (x - score) ** 2, 0) / (n - 1)
  const spread = score * (1 - score)
  const effective = variance > 0 && spread > 0 ? Math.min(Math.max(trials, n), Math.max(n, (spread * n) / variance)) : n
  const z = effective > n ? studentT975(n - 1) : 1.96
  const shrink = 1 + (z * z) / effective
  const center = (score + (z * z) / (2 * effective)) / shrink
  const half = (z / shrink) * Math.sqrt(spread / effective + (z * z) / (4 * effective * effective))
  return { score, low: Math.max(0, center - half), high: Math.min(1, center + half) }
}

// Two-sided 95% quantiles of Student's t for 1 to 30 degrees of freedom; past that, a series in 1/df.
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042]
function studentT975(df: number): number {
  if (df <= T975.length) return T975[Math.max(1, df) - 1]
  const z = 1.959964
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df)
}

/** A case's majority result across trials: true, false, or undefined on a tie. */
export function majority(passRate: number | undefined): boolean | undefined {
  if (passRate === undefined || passRate === 0.5) return undefined
  return passRate > 0.5
}
