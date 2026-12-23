import { describe, expect, it } from 'vitest'
import { splitOf } from './split.js'

describe('splitOf', () => {
  it('is stable for the same id', () => {
    expect(splitOf('case-42', 0.3)).toBe(splitOf('case-42', 0.3))
  })

  it('holds out roughly the requested share', () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `case-${i}`)
    const test = ids.filter((id) => splitOf(id, 0.3) === 'test').length
    expect(test / ids.length).toBeGreaterThan(0.26)
    expect(test / ids.length).toBeLessThan(0.34)
  })

  it('keeps existing test membership and takes the validation fraction of all IDs', () => {
    const ids = Array.from({ length: 5000 }, (_, i) => `case-${i}`)
    expect(splitOf('case-1', 0.2)).toBe('test')
    expect(splitOf('case-42', 0.2)).toBe('train')
    const splits = ids.map((id) => splitOf(id, 0.2, 0.2))
    expect(ids.filter((_, i) => splits[i] === 'test')).toEqual(ids.filter((id) => splitOf(id, 0.2) === 'test'))
    const validation = splits.filter((split) => split === 'validation')
    expect(validation.length / ids.length).toBeGreaterThan(0.18)
    expect(validation.length / ids.length).toBeLessThan(0.22)
  })

  it('allows validation without a test set', () => {
    expect(splitOf('a', undefined, 0.2)).toBe('train')
    expect(splitOf('b', undefined, 0.2)).toBe('validation')
  })

  it('puts everything in train without either share', () => {
    expect(splitOf('anything', undefined)).toBe('train')
    expect(splitOf('anything', 0)).toBe('train')
  })

  it('rejects invalid shares and requires room for training cases', () => {
    for (const share of [0, -0.1, 1, NaN, Infinity, '0.2' as unknown as number]) {
      if (share !== 0) expect(() => splitOf('a', share)).toThrow(/holdout/)
      expect(() => splitOf('a', undefined, share)).toThrow(/validation/)
    }
    expect(() => splitOf('a', 0.6, 0.4)).toThrow(/less than 1/)
    expect(() => splitOf('a', 0.6, 0.5)).toThrow(/less than 1/)
  })
})
