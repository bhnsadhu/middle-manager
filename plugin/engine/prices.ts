import { type Tier, tierOf } from './tiers.ts'

/** US dollars per million tokens. */
export type Rates = { input: number; write5m: number; write1h: number; read: number; output: number }

/** What one request used, as the API reports it. */
export type Usage = {
  model: string
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  ephemeral_1h_input_tokens?: number
}

const rates = (input: number, output: number, read: number): Rates => ({
  input,
  write5m: input * 1.25,
  write1h: input * 2,
  read,
  output,
})

// https://platform.claude.com/docs/en/about-claude/pricing, checked 2026-12-30.
const LIST: readonly [RegExp, Rates][] = [
  [/(fable|mythos)-5-2/, rates(8, 40, 0.2)],
  [/(fable|mythos)-5-1/, rates(10, 50, 0.25)],
  [/(fable|mythos)-5/, rates(10, 50, 1)],
  [/opus-5-[56]/, rates(4, 20, 0.2)],
  [/opus-(5|4-[5-8])/, rates(5, 25, 0.5)],
  [/opus-4/, rates(15, 75, 1.5)],
  [/sonnet-5-[56]/, rates(2, 10, 0.1)],
  [/sonnet-5/, rates(2, 10, 0.2)],
  [/sonnet/, rates(3, 15, 0.3)],
  [/haiku-4/, rates(1, 5, 0.1)],
]
const HAIKU = rates(0.1, 0.5, 0.01)
const HAIKU_LONG = rates(0.5, 2.5, 0.05)
/** Haiku 5.5 costs five times more once the whole prompt, cached part included, passes this. */
export const HAIKU_LONG_PROMPT = 100_000

const CURRENT: Record<Tier, Rates> = {
  haiku: HAIKU,
  sonnet: rates(2, 10, 0.1),
  opus: rates(4, 20, 0.2),
  fable: rates(8, 40, 0.2),
}

/** The list price of a model (a full id, or just its tier) for a prompt of this many tokens. */
export function ratesOf(model: string, promptTokens: number): Rates {
  const id = model.toLowerCase().replaceAll('.', '-')
  const tier = tierOf(id) ?? 'opus'
  const older = id === tier ? undefined : LIST.find(([pattern]) => pattern.test(id))
  if (older) return older[1]
  if (tier === 'haiku' && promptTokens > HAIKU_LONG_PROMPT) return HAIKU_LONG
  return CURRENT[tier]
}

/**
 * How many tokens of conversation a model can take. On some providers `haiku` still is the 4.5, so a Haiku that hasn't
 * shown which one it is counts as that.
 */
export const windowOf = (model: string) =>
  /^haiku$|haiku-4|sonnet-4|opus-4(?!-[78])|claude-3/.test(model.toLowerCase().replaceAll('.', '-')) ? 200_000 : 1_000_000

export const promptTokens = (usage: Usage) =>
  usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens

/** What a request cost at list price, in dollars. */
export function costOf(usage: Usage): number {
  const price = ratesOf(usage.model, promptTokens(usage))
  const for1h = usage.ephemeral_1h_input_tokens ?? 0
  const for5m = usage.cache_creation_input_tokens - for1h
  return (
    (usage.input_tokens * price.input +
      usage.cache_read_input_tokens * price.read +
      for5m * price.write5m +
      for1h * price.write1h +
      usage.output_tokens * price.output) /
    1e6
  )
}
