import { ratesOf } from '../../plugin/engine/prices.ts'
import { band } from './band.ts'
import { decide } from './decide.ts'
import { EXAMPLE } from './prompts.ts'

/** Where the slider starts, in thousands of tokens. */
export const START = 100
/** How many prompts have been answered in this chat already. */
const TURNS = 6

/** What a chat of this many thousand tokens does to the next pick. */
export function lengthOf(thousands: number) {
  const tokens = thousands * 1000
  const price = (tier: 'sonnet' | 'opus', kind: 'write1h' | 'read') => `$${((tokens * ratesOf(tier, tokens)[kind]) / 1e6).toFixed(2)}`
  const desk = decide(EXAMPLE, { tokens, turns: thousands === 0 ? 0 : TURNS })
  return {
    size: thousands === 0 ? 'Brand new' : `${thousands}K tokens`,
    cost: price('sonnet', 'write1h'),
    keep: price('opus', 'read'),
    tier: desk.job!.tier,
    band: band(desk),
  }
}
