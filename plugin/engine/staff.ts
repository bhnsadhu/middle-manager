import { ratesOf, windowOf } from './prices.ts'
import {
  type Effort,
  type Need,
  type Size,
  TIERS,
  type Tier,
  lessEffort,
  moreEffort,
  raised,
  rank,
  tierFor,
  weaker,
} from './tiers.ts'

/** What a Claude still remembers of this conversation: tokens in its prompt cache, and until when. */
export type Memory = { tokens: number; until: number }
export type Memories = Partial<Record<Tier, Memory>>

/** Everything the decision depends on. */
export type Situation = {
  need: Need
  /** The person's own pick, and the most senior Claude the manager may use. */
  home: Tier
  /** Tokens in the conversation so far. */
  context: number
  memories: Memories
  /** Prompts already answered in this conversation. */
  turns: number
  now: number
  ttl: '5m' | '1h'
  /** Claudes this account can't reach right now. */
  away?: readonly Tier[]
  models?: Models
}

/** Which model each Claude is on this account, for those that have shown it. The others count as the newest. */
export type Models = Partial<Record<Tier, string>>

export type Reason =
  /** The cheapest Claude that can do the job is also the cheapest way to get it done. */
  | 'fits'
  /** A cheaper Claude could do it, but catching it up costs more than it saves. */
  | 'briefed'
  /** A cheaper Claude could do it, but can't be reached right now. */
  | 'away'
  /** A cheaper Claude could do it, but can't take a conversation this long. */
  | 'full'
  /** The job wants someone above the person's own model. */
  | 'capped'

export type Assignment = { tier: Tier; reason: Reason; wanted: Tier }

/** Requests, output and new context one prompt takes, by size. Averages over 800 real prompts, see bench/. */
export const TYPICAL: Record<Size, { requests: number; output: number; growth: number }> = {
  S: { requests: 5, output: 1_400, growth: 4_400 },
  M: { requests: 13, output: 5_000, growth: 12_900 },
  L: { requests: 22, output: 9_700, growth: 21_200 },
}

/**
 * How much more a cheaper Claude writes for the same job than the person's own model does: longer answers from
 * Haiku, longer thinking from Sonnet. Also from bench/.
 */
export const WRITES_MORE = 1.7

/**
 * A conversation that has run for a while will probably run for a while longer, so the one-time cost of
 * catching a Claude up is spread over the prompts still to come. In bench/, more than this saved no more and
 * left more sessions dearer than they had been.
 */
const promptsToShareItWith = (turns: number) => 1 + 0.2 * turns

/** Whether a model can take a conversation this long, with room left for what it reads and writes on the job. */
export const hasRoom = (model: string, tokens: number) => tokens <= windowOf(model) - 40_000

/** What one prompt would cost on this Claude, its catching up included. */
export function estimate(tier: Tier, on: Omit<Situation, 'away'>): number {
  const job = TYPICAL[on.need.size]
  const memory = on.memories[tier]
  const remembered = memory && memory.until > on.now ? Math.min(memory.tokens, on.context) : 0
  const price = ratesOf(on.models?.[tier] ?? tier, on.context + job.growth / 2)
  const write = on.ttl === '1h' ? price.write1h : price.write5m
  const share = promptsToShareItWith(on.turns)

  const reading = job.requests * on.context * price.read + (job.requests - 1) * (job.growth / 2) * price.read
  const catchingUp = ((on.context - remembered) * (write - price.read)) / share
  const output = job.output * (tier === on.home ? 1 : WRITES_MORE)
  let total = reading + catchingUp + job.growth * write + output * price.output

  if (tier !== on.home) {
    // The person's own model has to read what was said here when the conversation comes back to it.
    const home = ratesOf(on.models?.[on.home] ?? on.home, on.context)
    total += (job.growth * ((on.ttl === '1h' ? home.write1h : home.write5m) - home.read)) / share
  }
  return total / 1e6
}

/**
 * How hard this Claude should think, given what the person set for their own model. On a job that fits it, their own
 * model thinks exactly as hard as they said. A stand-in gets a step longer, which closed most of the gap in bench/.
 */
export function effortFor(tier: Tier, need: Need, home: Tier, session: Effort = 'medium'): Effort {
  const spare = rank(tier) - (need.grade - 1)
  const isHard = need.grade >= 3
  if (spare < 0) return moreEffort('high', session)
  // Errands don't count: there is nothing to make up for.
  const isStandIn = need.grade >= 2 && spare === 0 && rank(tier) < rank(home)
  if (isStandIn) return isHard ? moreEffort('high', session) : lessEffort(raised(session), 'high')
  if (isHard || (tier === home && spare === 0)) return session
  return lessEffort(spare >= need.grade ? 'low' : 'medium', session)
}

/**
 * Picks who does the job: of the Claudes good enough for it, up to the person's own model, the one that gets
 * it done for the least, counting what each would have to read to catch up.
 */
export function assign(on: Situation): Assignment {
  const wanted = tierFor(on.need.grade)
  const floor = weaker(wanted, on.home)
  const fits = (tier: Tier) => hasRoom(on.models?.[tier] ?? tier, on.context + TYPICAL[on.need.size].growth)
  const able = TIERS.filter(
    tier => rank(tier) >= rank(floor) && rank(tier) <= rank(on.home) && (tier === on.home || (!on.away?.includes(tier) && fits(tier))),
  )
  let tier = on.home
  let least = Infinity
  for (const candidate of able) {
    const cost = estimate(candidate, on)
    if (cost < least) [tier, least] = [candidate, cost]
  }
  const whyNot: Reason = on.away?.includes(wanted) ? 'away' : fits(wanted) ? 'briefed' : 'full'
  const reason: Reason = rank(wanted) > rank(on.home) ? 'capped' : tier === wanted ? 'fits' : whyNot
  return { tier, reason, wanted }
}
