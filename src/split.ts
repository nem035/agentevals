import { createHash } from 'node:crypto'
import type { Split } from './types.js'

export function validateShares(holdout?: number, validation?: number, context = 'splitOf') {
  for (const [name, share] of Object.entries({ holdout, validation })) {
    if (share !== undefined && !(Number.isFinite(share) && share > 0 && share < 1)) {
      throw new Error(`${context}: \`${name}\` must be between 0 and 1, like 0.3`)
    }
  }
  if ((holdout ?? 0) + (validation ?? 0) >= 1) {
    throw new Error(`${context}: \`holdout\` and \`validation\` must add up to less than 1`)
  }
}

/**
 * Split by stable case or group ID. Both fractions refer to the full set.
 * Adding validation keeps the same test IDs as a two-way split.
 */
export function splitOf(caseId: string, holdout?: number, validation?: number): Split {
  // The original public helper treated a zero holdout as disabled.
  validateShares(holdout === 0 ? undefined : holdout, validation)
  if (holdout && hashToUnit(caseId) < holdout) return 'test'
  if (validation) {
    // Sample the remaining IDs independently. A second FNV threshold would
    // cluster similar IDs (e.g. email-1, email-2, ...) into the same split.
    const draw = createHash('sha256').update('validation:').update(caseId).digest().readUInt32BE(0) / 0x100000000
    if (draw < validation / (1 - (holdout ?? 0))) return 'validation'
  }
  return 'train'
}

/** FNV-1a 32-bit hash mapped to [0, 1). */
function hashToUnit(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) / 0x100000000
}
