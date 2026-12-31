/**
 * Replays recorded sessions through the plugin's own engine, with the judge's real answers, and prices every
 * request at today's list prices.
 *
 *   node bench/replay.ts [--fit]
 *
 * Without --fit it also writes replay.json, which the website reads.
 *
 * What is recorded stays fixed: the prompts, the requests each one set off, their tokens and their timing. What
 * changes is who gets each request, so what is in whose cache, and how much is written: a cheaper Claude writes as
 * much more than Opus as it did in exercises.json and live.json. That is nearly all thinking, which stays in its own
 * prompt and in nobody else's. The bill is not the plugin's own estimate: a separate model of the API's cache works
 * out what each request would have read and written.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { obvious } from '../plugin/engine/need.ts'
import { MAIN, arrive, catchUp, file, give, newDesk, openOffice, send } from '../plugin/engine/office.ts'
import { type Usage, costOf, ratesOf } from '../plugin/engine/prices.ts'
import { type Grade, type Need, type Size, TIERS, type Tier, rank, tierFor, tierOf, weaker } from '../plugin/engine/tiers.ts'
import type { Attempt } from './exercises.ts'
import type { Decisions } from './judge.ts'
import { load as loadLive, standIns } from './live.ts'
import { type Request, type Session, isForFitting, load } from './sessions.ts'

/** Today's Claude of the same tier, whichever one the session was recorded with. */
const TODAY: Record<Tier, string> = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6', fable: 'claude-fable-5-2' }
/** Claude Code's own default for all of them. */
const EFFORT = 'medium'
/** Tokens a compaction's summary comes to. */
const SUMMARY = 3_000
const TTL = { '1h': 3_600_000, '5m': 300_000 }
/**
 * An approved plan that is about to be carried out. The judge never saw these, but 49 of the prompts it did see were a
 * plan to carry out, and this is what it called most of them.
 */
const BUILDING: Need = { grade: 2, size: 'M' }
const senior = (need: Need): Need => ({ ...need, grade: Math.max(3, need.grade) as Grade })

const attempts = Object.values(JSON.parse(await readFile(join(import.meta.dirname, 'exercises.json'), 'utf8')) as Record<string, Attempt[]>).flat()
const answers = standIns(await loadLive())
const written = (arm: Attempt['arm']) =>
  attempts.filter(each => each.arm === arm).reduce((sum, { output }) => sum + output, 0) + answers.reduce((sum, each) => sum + each[arm].output, 0)
/** How much more a cheaper Claude writes for the same job than Opus does. */
const LONGER = written('managed') / written('alone')

/**
 * Who does what: given a prompt's need, or undefined when the turn started on its own. `turn` says that Claude went
 * into plan mode on the way, or that its plan was approved.
 */
type Plan = (home: Tier) => (at: { need?: Need; context?: number; now: number }) => {
  who: () => Tier
  done: (usage: Usage, now: number) => void
  turn: (to: 'planning' | 'building', now: number) => unknown
}

const alone: Plan = home => () => ({ who: () => home, done: () => {}, turn: () => {} })

/** The same grades, but always to the cheapest Claude good enough, whatever it has to re-read. */
const naive: Plan = home => {
  let job: Need = { grade: 4, size: 'M' }
  return ({ need }) => {
    job = need ?? job
    return { who: () => weaker(tierFor(job.grade), home), done: () => {}, turn: to => (job = to === 'building' ? BUILDING : senior(job)) }
  }
}

const managed: Plan = home => {
  const office = openOffice()
  office.models = { ...TODAY }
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
      who: () => {
        return tierOf(send(office, desk, step, now).model ?? TODAY[home])!
      },
      done: (usage, at) => {
        file(office, desk, usage, at)
        if (need && !isCounted) desk.turns += 1
        isCounted = true
      },
      turn: (to, at) => {
        if (!desk.job) return
        const next = to === 'building' ? BUILDING : senior(desk.job.need)
        catchUp(desk, desk.context, at)
        give(office, desk, next, at)
      },
    }
  }
}

/** The plugin, if whoever wrote a plan also built it. */
const kept: Plan = home => {
  const next = managed(home)
  return at => {
    const job = next(at)
    return { ...job, turn: (to, now) => to === 'planning' && job.turn(to, now) }
  }
}

/** `after` is the bill after each prompt. */
type Outcome = { cost: number; after: number[]; by: Record<Tier, number>; paid: Record<Tier, number>; requests: number; compactions: number; compacting: number }

/** Runs one session under a plan and adds up the bill. */
function run(session: Session, needs: (Need | undefined)[], home: Tier, ttl: '5m' | '1h', plan: Plan): Outcome {
  const outcome: Outcome = { cost: 0, after: [], by: { haiku: 0, sonnet: 0, opus: 0, fable: 0 }, paid: { haiku: 0, sonnet: 0, opus: 0, fable: 0 }, requests: 0, compactions: 0, compacting: 0 }
  // What the API holds for each model: how much of the conversation's start, and since when.
  const cache = Object.fromEntries(TIERS.map(tier => [tier, { tokens: 0, at: -Infinity }])) as Record<Tier, { tokens: number; at: number }>
  // What each has thought beyond what is on record. A Claude keeps its own thinking in its prompt; nobody else sees it.
  const thoughts: Record<Tier, number> = { haiku: 0, sonnet: 0, opus: 0, fable: 0 }
  const next = plan(home)
  let previous: { recorded: number; prompt: number; at: number } | undefined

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
      const summing = costOf(usageOf(home, previous.prompt, SUMMARY, first.at))
      outcome.cost += summing
      outcome.paid[home] += summing
      outcome.compactions += 1
      outcome.compacting += summing
      for (const tier of TIERS) cache[tier] = { tokens: 0, at: -Infinity }
      for (const tier of TIERS) thoughts[tier] = 0
      previous = undefined
    }
    const { who, done, turn } = next({ need: needs[i], context: previous?.prompt, now: first.at })
    let then: Request['then']
    for (const request of prompt.requests) {
      if (then) turn(then, request.at)
      then = request.then
      // How much of the conversation stayed the same since the last request. When far less came from the cache
      // than was there, something in the prompt had changed, for every model alike.
      let same = previous?.recorded ?? 0
      if (previous && request.at - previous.at <= TTL['1h'] && request.read < previous.recorded * 0.5) same = request.read
      if (request.prompt < same) same = Math.min(same, request.read || request.prompt)
      for (const tier of TIERS) cache[tier].tokens = Math.min(cache[tier].tokens, same + thoughts[tier])

      const tier = who()
      const prompt = request.prompt + thoughts[tier]
      const output = request.output * (rank(tier) < rank(home) ? LONGER : 1)
      const usage = usageOf(tier, prompt, output, request.at)
      thoughts[tier] += output - request.output
      done(usage, request.at)
      const cost = costOf(usage)
      outcome.cost += cost
      outcome.paid[tier] += cost
      outcome.by[tier] += 1
      outcome.requests += 1
      previous = { recorded: request.prompt, prompt, at: request.at }
    }
    outcome.after.push(outcome.cost)
  })
  return outcome
}

/** The model most of a session's requests went to. */
const homeOf = (session: Session) => {
  const count = new Map<Tier | undefined, number>()
  for (const { requests } of session.prompts) for (const { model } of requests) count.set(tierOf(model), (count.get(tierOf(model)) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** Reads `2M` the way judge.ts wrote it down. */
function decision(code: string): Need {
  const found = /^([1-4])([SML])$/.exec(code)
  if (!found) throw new Error(`decisions.json has "${code}" for a prompt the judge was asked about`)
  return { grade: Number(found[1]) as Grade, size: found[2] as Size }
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

/**
 * Every time one session was behind for a while, so that /payroll would have shown a loss: how many prompts later it
 * was level again, or null when it ended before that.
 */
function losses({ prompts }: Session, own: Outcome, team: Outcome, salaryEach: number): (number | null)[] {
  const found: (number | null)[] = []
  let [typed, judged, since] = [0, 0, -1]
  prompts.forEach(({ text }, i) => {
    if (text !== undefined) typed += 1
    if (text !== undefined && !obvious(text)) judged += 1
    const isGoingOn = i + 1 < prompts.length && prompts[i + 1]!.text === undefined
    if (isGoingOn) return
    const isBehind = own.after[i]! - team.after[i]! - judged * salaryEach <= -0.005
    if (isBehind && since < 0) {
      since = typed
      found.push(null)
    } else if (!isBehind && since >= 0) {
      found[found.length - 1] = typed - since
      since = -1
    }
  })
  return found
}

/** What a set of sessions came to under one plan. Dollars, and shares from 0 to 1. */
export type Result = {
  alone: number
  cost: number
  saved: number
  low: number
  high: number
  sessions: number
  dearer: number
  /** What each Claude was paid, and the judge. Together they are the cost. */
  paid: Record<Tier | 'judge', number>
  /** Each Claude's share of the requests. */
  requests: Record<Tier, number>
  /** How often the conversation was compacted, and what that cost, which is part of the cost above. */
  compacting: { times: number; alone: number; cost: number }
  /** How often a session was behind for a while, in how many of them, and how many prompts it took to be level again when it was. */
  behind: { times: number; sessions: number; levelAfter: number[] }
}

/** What the sessions with an approved plan came to: on one model, if whoever planned also builds, and as the plugin does it. */
export type Plans = { sessions: number; approved: number; alone: number; kept: number; managed: number }

export async function replay(half: 'fit' | 'check', ttl: '5m' | '1h', home: Tier = 'opus', log = console.log) {
  const { sessions: decided, judge } = JSON.parse(await readFile(join(import.meta.dirname, 'decisions.json'), 'utf8')) as Decisions
  const sessions = (await load()).filter(session => decided[session.id] && isForFitting(session) === (half === 'fit') && homeOf(session) === 'opus')
  const needsOf = (session: Session) =>
    session.prompts.map(({ text, isPlan }, i) => {
      if (text === undefined) return undefined
      const need = obvious(text) ?? decision(decided[session.id]![i]!)
      return isPlan ? senior(need) : need
    })
  const salaryEach = (judge.input * ratesOf('haiku', 1000).input + judge.output * ratesOf('haiku', 1000).output) / 1e6 / judge.asked
  const approved = (session: Session) => session.prompts.flatMap(({ requests }) => requests).filter(({ then }) => then === 'building').length
  const asked = (session: Session) => session.prompts.filter(({ text }) => text !== undefined && !obvious(text)).length + approved(session)

  const runs = (plan: Plan) => sessions.map(session => run(session, needsOf(session), home, ttl, plan))
  const base = runs(alone)
  const total = (list: Outcome[]) => list.reduce((sum, { cost }) => sum + cost, 0)
  log(`\n${half} half, ${ttl} cache: ${sessions.length} sessions, ${sessions.reduce((n, s) => n + asked(s), 0)} prompts judged, ${base.reduce((n, r) => n + r.requests, 0)} requests, ${home} alone $${total(base).toFixed(2)}`)
  const bills = (outcomes: Outcome[]) => outcomes.map(({ cost }, i) => cost + asked(sessions[i]!) * salaryEach)
  const report = (name: string, outcomes: Outcome[]): Result => {
    const costs = bills(outcomes)
    const pairs = costs.map((other, i) => ({ alone: base[i]!.cost, other }))
    const cost = costs.reduce((a, b) => a + b, 0)
    const saved = 1 - cost / total(base)
    const [low, high] = spread(pairs)
    const dearer = pairs.filter(pair => pair.other > pair.alone * 1.01).length
    const each = (value: (tier: Tier) => number) => Object.fromEntries(TIERS.map(tier => [tier, value(tier)])) as Record<Tier, number>
    const requests = each(tier => outcomes.reduce((n, o) => n + o.by[tier], 0) / outcomes.reduce((n, o) => n + o.requests, 0))
    const paid = { ...each(tier => outcomes.reduce((n, o) => n + o.paid[tier], 0)), judge: cost - total(outcomes) }
    const by = TIERS.map(tier => `${tier} ${percent(requests[tier])}`).join(', ')
    const sum = (list: Outcome[], of: 'compactions' | 'compacting') => list.reduce((n, o) => n + o[of], 0)
    const compacting = { times: sum(outcomes, 'compactions'), alone: sum(base, 'compacting'), cost: sum(outcomes, 'compacting') }
    const slumps = outcomes.map((outcome, i) => losses(sessions[i]!, base[i]!, outcome, salaryEach))
    const levelAfter = slumps.flat().filter(prompts => prompts !== null).sort((a, b) => a - b)
    const behind = { times: slumps.flat().length, sessions: slumps.filter(({ length }) => length > 0).length, levelAfter }
    log(`  ${name.padEnd(8)} $${cost.toFixed(2)}, ${percent(saved)} less (95%: ${percent(low)} to ${percent(high)}), dearer than ${home} alone in ${dearer} sessions; requests: ${by}`)
    log(`  ${' '.repeat(8)} ${compacting.times} compactions, $${compacting.cost.toFixed(2)} of that; alone $${compacting.alone.toFixed(2)}`)
    log(`  ${' '.repeat(8)} behind for a while ${behind.times} times in ${behind.sessions} sessions, level again ${levelAfter.length} times, after ${levelAfter.join(' ')} prompts`)
    return { alone: total(base), cost, saved, low, high, sessions: pairs.length, dearer, paid, requests, compacting, behind }
  }

  const team = runs(managed)
  const withPlans = (costs: number[]) => costs.reduce((sum, cost, i) => sum + (approved(sessions[i]!) > 0 ? cost : 0), 0)
  const plans: Plans = {
    sessions: sessions.filter(session => approved(session) > 0).length,
    approved: sessions.reduce((n, session) => n + approved(session), 0),
    alone: withPlans(base.map(({ cost }) => cost)),
    kept: withPlans(bills(runs(kept))),
    managed: withPlans(bills(team)),
  }
  const results = { naive: report('naive', runs(naive)), managed: report('managed', team), plans }
  log(`  ${plans.sessions} of the sessions have ${plans.approved} approved plans: ${home} alone $${plans.alone.toFixed(2)}, managed $${plans.managed.toFixed(2)}, and $${plans.kept.toFixed(2)} if whoever planned also builds`)
  return results
}

if (import.meta.main) {
  const isFit = process.argv.includes('--fit')
  console.log(`A cheaper Claude writes ${LONGER.toFixed(2)} times as much.`)
  const all: Record<string, Record<string, Awaited<ReturnType<typeof replay>>>> = {}
  for (const home of ['opus', 'fable'] as const) for (const ttl of ['1h', '5m'] as const) (all[home] ??= {})[ttl] = await replay(isFit ? 'fit' : 'check', ttl, home)
  if (!isFit) await writeFile(join(import.meta.dirname, 'replay.json'), `${JSON.stringify(all, (_, value) => (typeof value === 'number' ? Number(value.toFixed(4)) : value), 1)}\n`)
}
