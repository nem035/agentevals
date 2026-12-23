import { describe, expect, it } from 'vitest'
import { luckCheck, majority, scoreRange } from './stats.js'

describe('luckCheck', () => {
  it('matches the exact coin-toss odds', () => {
    expect(luckCheck(7, 2).chance).toBeCloseTo(184 / 1024, 6) // 0.2+1.8+7.0 on each side = 18%
    expect(luckCheck(7, 2).probablyReal).toBe(false)
    expect(luckCheck(10, 2).chance).toBeCloseTo(0.0386, 3)
    expect(luckCheck(10, 2).probablyReal).toBe(true)
    expect(luckCheck(5, 0).chance).toBeCloseTo(2 / 32, 6)
    expect(luckCheck(5, 9).chance).toBeCloseTo(0.424, 3)
  })

  it('reports the gap as B minus A', () => {
    expect(luckCheck(7, 2).gap).toBe(-5)
    expect(luckCheck(2, 7).gap).toBe(5)
  })

  it('says how many disagreements could ever pass', () => {
    expect(luckCheck(5, 0).needed).toBe(6) // 5 of 5 one way is 6.25%, over 5%
    expect(luckCheck(6, 0).probablyReal).toBe(true)
    expect(luckCheck(0, 0, 0.01).needed).toBe(8)
  })

  it('rejects a cutoff outside 0 to 1', () => {
    for (const bad of [0, 1, 2, -0.1, Number.NaN]) expect(() => luckCheck(1, 1, bad)).toThrow(RangeError)
  })

  it('treats no disagreements as no evidence', () => {
    expect(luckCheck(0, 0)).toMatchObject({ chance: 1, probablyReal: false, disagreements: 0 })
  })

  it('rejects invalid counts in either position and an unsafe total', () => {
    for (const bad of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => luckCheck(bad, 1)).toThrow(RangeError)
      expect(() => luckCheck(1, bad)).toThrow(RangeError)
    }
    expect(() => luckCheck(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError)
  })

  it('counts outcomes on both sides, including the observed split', () => {
    expect(luckCheck(3, 1).chance).toBeCloseTo(10 / 16, 14)
    expect(luckCheck(4, 1).chance).toBeCloseTo(12 / 32, 14)
    expect(luckCheck(6, 0, 1 / 32).probablyReal).toBe(false)
  })

  it('gives exactly 1 for the most balanced splits, even when 2^-n underflows', () => {
    for (const [a, b] of [[1, 0], [1, 1], [550, 550], [537, 538], [500_000, 500_000]]) {
      expect(luckCheck(a, b)).toMatchObject({ chance: 1, probablyReal: false })
    }
  })

  it('matches exact binomial counts for large even and odd totals', () => {
    // Reference: sum C(a + b, k) for k = 0 through min(a, b) using integers, then divide by 2^(a + b - 1).
    for (const [a, b, expected] of [
      [536, 539, 0.9513634213678245],
      [1001, 999, 0.9821609888541457],
      [5100, 4900, 0.04658552770494739],
      [1000, 100, 2.3274498138259826e-187],
    ]) {
      const result = luckCheck(a, b)
      expect(result.chance / expected).toBeCloseTo(1, 12)
      expect(result.probablyReal).toBe(expected < 0.05)
      expect(luckCheck(b, a).chance).toBe(result.chance)
    }
  })

  it('keeps the smallest representable two-sided sweep probability', () => {
    expect(luckCheck(1075, 0).chance).toBe(Number.MIN_VALUE)
    expect(luckCheck(0, 10_000)).toMatchObject({ chance: 0, probablyReal: true })
  })
})

describe('scoreRange', () => {
  it('averages per-case pass rates and counts each case once', () => {
    const r = scoreRange([1, 1, 0, 0.5])!
    expect(r.score).toBeCloseTo(0.625)
    expect(r.low).toBeLessThan(r.score)
    expect(r.high).toBeGreaterThan(r.score)
  })

  it('stays honest when every case passes or every case fails', () => {
    const five = scoreRange([1, 1, 1, 1, 1])!
    expect(five.low).toBeCloseTo(0.566, 3) // Wilson for 5 of 5
    expect(five.high).toBe(1)
    expect(scoreRange(Array(20).fill(1))!.low).toBeGreaterThan(five.low) // more cases, narrower
    const none = scoreRange([0, 0, 0])!
    expect(none.low).toBe(0)
    expect(none.high).toBeGreaterThan(0.4)
  })

  it('matches the Wilson interval for one trial per case', () => {
    const r = scoreRange([...Array(69).fill(1), ...Array(11).fill(0)])! // 69 of 80
    expect(r.low).toBeCloseTo(0.7703, 3) // textbook Wilson, 95%
    expect(r.high).toBeCloseTo(0.9215, 3)
  })

  it('narrows with more trials only as far as the cases really vary', () => {
    const rates = [1, 1, 2 / 3, 1, 1 / 3, 1, 1, 1, 2 / 3, 1, 1, 1]
    const oneEach = scoreRange(rates, rates.length)!
    const threeEach = scoreRange(rates, rates.length * 3)!
    expect(threeEach.high - threeEach.low).toBeLessThan(oneEach.high - oneEach.low)
    const allPass = scoreRange(Array(5).fill(1), 15)!
    expect(allPass.low).toBeCloseTo(0.566, 3) // no variation: count cases, not trials
  })

  it('widens with Student t when few cases share many trials', () => {
    const r = scoreRange([0.9, 0.8, 0.85], 90)! // 3 cases x 30 trials
    const z = scoreRange([0.9, 0.8, 0.85], 3)! // counting cases only
    expect(r.low).toBeCloseTo(0.631, 2) // t with 2 degrees of freedom is 4.3, not 1.96 (which gave 0.762)
    expect(r.high - r.low).toBeLessThan(z.high - z.low) // trials still narrow it
  })

  it('handles tiny inputs', () => {
    expect(scoreRange([])).toBeUndefined()
    expect(scoreRange([1])).toEqual({ score: 1, low: 1, high: 1 })
  })
})

describe('majority', () => {
  it('uses the majority result and leaves ties out', () => {
    expect(majority(2 / 3)).toBe(true)
    expect(majority(1 / 3)).toBe(false)
    expect(majority(0.5)).toBeUndefined()
    expect(majority(undefined)).toBeUndefined()
  })
})
