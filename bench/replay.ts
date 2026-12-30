/**
 * Replays recorded sessions through the plugin's own engine, with the judge's real answers, and prices every
 * request at today's list prices.
 *
 *   node bench/replay.ts [--fit]
 *
 * What is recorded stays fixed: the prompts, the requests each one set off, their tokens and their timing. What
 * changes is who gets each request, and so what is in whose cache. The bill is not the plugin's own estimate: a
 * separate model of the API's cache works out what each request would have read and written.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { obvious, verdict } from '../plugin/engine/need.ts'
import { MAIN, arrive, catchUp, file, give, newDesk, openOffice, send } from '../plugin/engine/office.ts'
import { type Usage, costOf, ratesOf } from '../plugin/engine/prices.ts'
import { type Need, TIERS, type Tier, tierOf } from '../plugin/engine/tiers.ts'
import type { Decisions } from './judge.ts'
import { type Session, isForFitting, load } from './sessions.ts'

/** Today's Claude of the same tier, whichever one the session was recorded with. */
const TODAY: Record<Tier, string> = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6', fable: 'claude-fable-5-2' }
const EFFORT = 'medium'
/** Tokens a compaction's summary comes to. */
const SUMMARY = 3_000
const TTL = { '1h': 3_600_000, '5m': 300_000 }

/** Who does what: given a prompt's need, or undefined when the turn started on its own. */
type Plan = (session: Session, home: Tier) => (at: { need?: Need; context?: number; now: number }) => { tierFor: () => Tier; done: (usage: Usage, now: number) => void }

const alone: Plan = (_, home) => () => ({ tierFor: () => home, done: () => {} })

/** The same grades, but always to the cheapest Claude good enough, whatever it has to re-read. */
const naive: Plan = (_, home) => {
  let tier = home
  return ({ need }) => {
    if (need) tier = TIERS[Math.min(need.grade - 1, TIERS.indexOf(home))]!
    return { tierFor: () => tier, done: () => {} }
  }
}

const managed: Plan = (_, home) => {
  const office = openOffice()
  const desk = newDesk(MAIN, TODAY[home], '')
  office.desks.set(MAIN, desk)
  let turn = 0
  return ({ need, context, now }) => {
    const step = { turnId: String(turn++), model: TODAY[home], effort: EFFORT } as const
    arrive(desk, step)
    if (need) {
      catchUp(desk, context, now)
      give(office, desk, need, now)
    }
    let isCounted = false
    return {
      tierFor: () => tierOf(send(office, desk, step, now).model ?? TODAY[home])!,
      done: (usage, at) => {
        file(desk, usage, at)
        if (need && !isCounted) desk.turns += 1
        isCounted = true
      },
    }
  }
}

type Outcome = { cost: number; by: Record<Tier, number>; requests: number; switches: number }

/** Runs one session under a plan and adds up the bill. */
function run(session: Session, needs: (Need | undefined)[], home: Tier, ttl: '5m' | '1h', plan: Plan): Outcome {
  const outcome: Outcome = { cost: 0, by: { haiku: 0, sonnet: 0, opus: 0, fable: 0 }, requests: 0, switches: 0 }
  // What the API holds for each model: how much of the conversation's start, and since when.
  const cache = Object.fromEntries(TIERS.map(tier => [tier, { tokens: 0, at: -Infinity }])) as Record<Tier, { tokens: number; at: number }>
  const next = plan(session, home)
  let previous: { prompt: number; at: number } | undefined
  let last: Tier | undefined

  const usageOf = (tier: Tier, prompt: number, output: number, now: number): Usage => {
    const held = cache[tier]
    const read = now - held.at <= TTL[ttl] ? Math.min(held.tokens, prompt) : 0
    cache[tier] = { tokens: prompt, at: now }
    const written = prompt - read
    return {
      model: TODAY[tier],
      input_tokens: 0,
      output_tokens: output,
      cache_read_input_tokens: read,
      cache_creation_input_tokens: written,
      ephemeral_1h_input_tokens: ttl === '1h' ? written : 0,
    }
  }

  session.prompts.forEach((prompt, i) => {
    const first = prompt.requests[0]!
    if (prompt.isCompacted && previous) {
      // Compacting always runs on the person's own model, which may have to read the whole conversation for it.
      outcome.cost += costOf(usageOf(home, previous.prompt, SUMMARY, first.at))
      for (const tier of TIERS) cache[tier] = { tokens: 0, at: -Infinity }
      previous = undefined
    }
    const { tierFor, done } = next({ need: needs[i], context: previous?.prompt, now: first.at })
    for (const request of prompt.requests) {
      // How much of the conversation stayed the same since the last request. When far less came from the cache
      // than was there, something in the prompt had changed, for every model alike.
      let same = previous?.prompt ?? 0
      if (previous && request.at - previous.at <= TTL['1h'] && request.read < previous.prompt * 0.5) same = request.read
      if (request.prompt < same) same = Math.min(same, request.read || request.prompt)
      for (const tier of TIERS) cache[tier].tokens = Math.min(cache[tier].tokens, same)

      const tier = tierFor()
      const usage = usageOf(tier, request.prompt, request.output, request.at)
      done(usage, request.at)
      outcome.cost += costOf(usage)
      outcome.by[tier] += 1
      outcome.requests += 1
      if (last && last !== tier) outcome.switches += 1
      last = tier
      previous = { prompt: request.prompt, at: request.at }
    }
  })
  return outcome
}

/** The model most of a session's requests went to. */
const homeOf = (session: Session) => {
  const count = new Map<Tier | undefined, number>()
  for (const { requests } of session.prompts) for (const { model } of requests) count.set(tierOf(model), (count.get(tierOf(model)) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`

/** The middle 95% of the saving over resampled sets of sessions. */
function spread(pairs: { alone: number; other: number }[]): [number, number] {
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const savings = Array.from({ length: 2000 }, () => {
    let [a, b] = [0, 0]
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[Math.floor(random() * pairs.length)]!
      a += pair.alone
      b += pair.other
    }
    return 1 - b / a
  }).sort((a, b) => a - b)
  return [savings[49]!, savings[1949]!]
}

export async function replay(half: 'fit' | 'check', ttl: '5m' | '1h', log = console.log) {
  const { sessions: decided, judge } = JSON.parse(await readFile(join(import.meta.dirname, 'decisions.json'), 'utf8')) as Decisions
  const sessions = (await load()).filter(session => decided[session.id] && isForFitting(session) === (half === 'fit') && homeOf(session) === 'opus')
  const needsOf = (session: Session) =>
    session.prompts.map(({ text }, i) => (text === undefined ? undefined : (obvious(text) ?? verdict(decided[session.id]![i]!) ?? { grade: 2 as const, size: 'M' as const })))
  const salaryEach = (judge.input * ratesOf('haiku', 1000).input + judge.output * ratesOf('haiku', 1000).output) / 1e6 / judge.asked
  const asked = (session: Session) => session.prompts.filter(({ text }) => text !== undefined && !obvious(text)).length

  const runs = (plan: Plan) => sessions.map(session => run(session, needsOf(session), 'opus', ttl, plan))
  const base = runs(alone)
  const total = (list: Outcome[]) => list.reduce((sum, { cost }) => sum + cost, 0)
  log(`\n${half} half, ${ttl} cache: ${sessions.length} sessions, ${sessions.reduce((n, s) => n + asked(s), 0)} prompts judged, ${base.reduce((n, r) => n + r.requests, 0)} requests, Opus alone $${total(base).toFixed(2)}`)
  const results: Record<string, { saved: number; low: number; high: number; worse: number }> = {}
  for (const [name, plan] of Object.entries({ naive, managed })) {
    const outcomes = runs(plan)
    const costs = outcomes.map((outcome, i) => outcome.cost + asked(sessions[i]!) * salaryEach)
    const pairs = costs.map((other, i) => ({ alone: base[i]!.cost, other }))
    const saved = 1 - costs.reduce((a, b) => a + b, 0) / total(base)
    const [low, high] = spread(pairs)
    const worse = pairs.filter(pair => pair.other > pair.alone * 1.01).length / pairs.length
    const by = TIERS.map(tier => `${tier} ${percent(outcomes.reduce((n, o) => n + o.by[tier], 0) / outcomes.reduce((n, o) => n + o.requests, 0))}`).join(', ')
    log(`  ${name.padEnd(8)} saves ${percent(saved)} (95%: ${percent(low)} to ${percent(high)}), dearer than Opus alone in ${percent(worse)} of sessions; requests: ${by}`)
    results[name] = { saved, low, high, worse }
  }
  return results
}

if (import.meta.main) for (const ttl of ['1h', '5m'] as const) await replay(process.argv.includes('--fit') ? 'fit' : 'check', ttl)
