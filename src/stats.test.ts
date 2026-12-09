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

  it('stays finite for large counts', () => {
    const r = luckCheck(300, 200)
    expect(Number.isFinite(r.chance)).toBe(true)
    expect(r.probablyReal).toBe(true)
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
