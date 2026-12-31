import { type Usage, costOf, promptTokens, ratesOf } from './prices.ts'
import { type Memories, type Models, type Reason, WRITES_MORE, assign, effortFor, hasRoom } from './staff.ts'
import { type Effort, type Grade, type Need, TIERS, type Tier, isEffort, promoted, rank, tierOf } from './tiers.ts'

/** Why someone is on the job: the policy's own reasons, plus the ones that overrule it. */
export type Why = Reason | 'asked' | 'stuck' | 'refused'

export type Job = {
  need: Need
  tier: Tier
  why: Why
  /** Who the job called for, whoever got it. */
  wanted: Tier
  /** Set when the first request goes out. */
  effort?: Effort
}

/** One conversation being worked on: the main one, or a subagent's. */
export type Desk = {
  id: string
  /** What it is working on, for the org chart. */
  label: string
  /** The model this conversation would run on if nobody managed it. */
  homeModel: string
  home: Tier
  homeEffort?: Effort
  job?: Job
  /** What is on the pile: a request or an approved plan nobody has sized up yet, or a job whose size is known. */
  inbox?: { request: string } | { plan: string } | { need: Need; what: 'a report' | 'the same job' | 'planning it' }
  /** For a subagent: the job it is a piece of. */
  partOf?: Need
  turnId?: string
  /** How hard this turn has been thinking since its first answer. Claude Code takes a new effort only along with a new message. */
  effort?: Effort
  /** Prompts answered so far. */
  turns: number
  context: number
  memories: Memories
  /** What the home model would have had in its cache, had it done everything. */
  homeMemory: { tokens: number; until: number }
  ttl: '5m' | '1h'
  /** The request that is out. Still set when the next one starts, it never came back: it was refused. */
  out?: { tier: Tier; managed: boolean }
  /** Hands off for the rest of the turn: `home` goes back to the person's model, `engine` leaves it to Claude Code. */
  handsOff?: 'home' | 'engine'
  /** The last turn ended before the job was done: interrupted, or nobody could answer. */
  isCutOff?: boolean
  /** Tool calls failed in a row. */
  failures: number
  isWorking: boolean
}

export type Office = { desks: Map<string, Desk>; away: Partial<Record<Tier, number>>; models: Models }

export const MAIN = 'main'
/** Tool calls that have to fail in a row before someone more senior takes over. */
export const STUCK_AFTER = 3
/** How long a Claude that refused a request is left alone. */
const AWAY_MS = 30 * 60_000
/** Tokens in the system prompt and tools, before a first answer says how many there are. */
export const EMPTY_CONVERSATION = 30_000
/** How much of a conversation's first request is usually cached already, from other conversations: 38% in bench/. */
const SHARED = 0.4

export const openOffice = (): Office => ({ desks: new Map(), away: {}, models: {} })

export const newDesk = (id: string, model: string, label: string): Desk => ({
  id,
  label,
  homeModel: model,
  home: tierOf(model) ?? 'opus',
  turns: 0,
  context: 0,
  memories: {},
  homeMemory: { tokens: 0, until: 0 },
  ttl: id === MAIN ? '1h' : '5m',
  failures: 0,
  isWorking: false,
})

export const sendAway = (office: Office, tier: Tier, now: number) => {
  office.away[tier] = now + AWAY_MS
}
/** Takes that back: nobody else got an answer either, so it wasn't about who was asked. */
export const callBack = (office: Office, tier: Tier) => {
  delete office.away[tier]
}
export const isAway = (office: Office, tier: Tier, now: number) => (office.away[tier] ?? 0) > now

/**
 * Whether a tool call was turned down, by the person, a permission rule or a hook, going by the words of Claude Code and
 * its VS Code extension. It never ran then, which says nothing about whoever made it.
 */
export const isTurnedDown = (error: string) =>
  /^\W*((the )?user (doesn't want|chose|rejected|declined)|denied by user|aborted\W*$|permission (to use|for this)|claude requested permission|pretooluse:|request interrupted|tool call (skipped|did not|not completed))|\b(needs|requires?) approval\b/i.test(error)

/**
 * Squares the desk with the conversation as it stands before a new job: `tokens` in it, or undefined when it
 * was just compacted and nobody's cache fits it any more.
 */
export function catchUp(desk: Desk, tokens: number | undefined, now: number): void {
  if (tokens === undefined) {
    // If a request was out, it came back as too long, which is not a refusal.
    desk.out = undefined
    desk.memories = {}
    desk.homeMemory = { tokens: 0, until: 0 }
  } else if (desk.context === 0) {
    // Picked up from an earlier run. The person's own model may well still have it cached, so assume it does:
    // that never makes a switch look better than it is.
    desk.homeMemory = { tokens, until: now + 60 * 60_000 }
    desk.memories = { [desk.home]: desk.homeMemory }
  }
  desk.context = tokens ?? 0
}

/** Decides who does a job at this desk. */
export function give(office: Office, desk: Desk, need: Need, now: number, asked?: Tier): void {
  if (asked) {
    // Someone called in by name gets no less time to think than the job in front of them is worth.
    const grade = Math.max(need.grade, rank(asked) + 1) as Grade
    desk.job = { need: { ...need, grade }, tier: asked, why: 'asked', wanted: asked }
    return
  }
  const { tier, reason, wanted } = assign({
    need,
    home: desk.home,
    context: desk.context || EMPTY_CONVERSATION,
    memories: desk.memories,
    turns: desk.turns,
    now,
    ttl: desk.ttl,
    away: TIERS.filter(each => isAway(office, each, now)),
    models: { ...office.models, [desk.home]: desk.homeModel },
  })
  desk.job = { need, tier, why: reason, wanted }
}

type Step = { turnId: string; model: string; effort?: Effort | number }

/** Notes what a turn starts with, or goes on with. `sessionModel` is the person's own pick, which only the main desk follows. */
export function arrive(desk: Desk, step: Step, sessionModel?: string): void {
  if (desk.turnId === step.turnId) {
    // Another model in the middle of a turn, with nothing refused: the person switched, or Claude Code did, which plans
    // on another one than it builds on with /model opusplan.
    if (desk.id === MAIN && !desk.out && !desk.handsOff && step.model !== desk.homeModel) {
      desk.homeModel = step.model
      desk.home = tierOf(step.model) ?? desk.home
      if (desk.job && desk.job.why !== 'asked' && rank(desk.job.tier) > rank(desk.home)) desk.job.tier = desk.home
    }
    return
  }
  const isFirst = desk.turnId === undefined
  desk.turnId = step.turnId
  desk.effort = undefined
  desk.homeEffort = isEffort(step.effort) ? step.effort : undefined
  desk.out = undefined
  desk.handsOff = undefined
  desk.failures = 0
  desk.isWorking = true
  if (desk.id !== MAIN) {
    // It was hired as one Claude and turned up as another: a setting outranks the manager.
    if (isFirst && desk.job && tierOf(step.model) !== desk.job.tier) desk.job = undefined
    return
  }
  desk.homeModel = step.model
  desk.home = tierOf(step.model) ?? desk.home
  // Someone else chose a model for this turn: a skill that names its own, or Claude Code itself.
  if (tierOf(step.model) === undefined || tierOf(step.model) !== tierOf(sessionModel ?? step.model)) desk.handsOff = 'engine'
}

/**
 * A plan is a job of its own. When Claude starts one in the middle of a turn, that is work for someone senior. Once it
 * is approved, carrying it out is another job, for whoever is cheapest for that. Someone asked for by name does both.
 */
export function turnTo(desk: Desk, next: 'planning' | { plan: string }): void {
  if (!desk.job || desk.job.why === 'asked' || desk.handsOff) return
  if (next === 'planning') desk.inbox = { need: { ...desk.job.need, grade: Math.max(3, desk.job.need.grade) as Grade }, what: 'planning it' }
  else desk.inbox = next
}

/** Whoever was sent didn't do it. They are left alone for a while, and the person's own model has the rest of the turn. */
function takeOff(office: Office, desk: Desk, now: number): void {
  const wanted = desk.out!.tier
  sendAway(office, wanted, now)
  desk.handsOff = 'home'
  if (desk.job) desk.job = { ...desk.job, tier: desk.home, why: 'refused', wanted, effort: undefined }
}

/**
 * What to change about the request that is about to go out, or nothing.
 *
 * Asked again before an answer was filed, whoever had the last request didn't take it: a limit is reached, or this
 * account can't use them. The person's own model gets it then, for the rest of the turn. If that one is refused too,
 * the choice is left to Claude Code, which has a list of fallbacks of its own.
 */
export function send(office: Office, desk: Desk, step: Step, now: number): { model?: string; effort?: Effort } {
  if (desk.out?.managed) {
    takeOff(office, desk, now)
  } else if (desk.out) {
    desk.handsOff = 'engine'
  }

  if (desk.handsOff === 'engine' || !desk.job) {
    desk.out = { tier: tierOf(step.model) ?? desk.home, managed: false }
    return {}
  }

  const job = desk.job
  if (desk.failures >= STUCK_AFTER) {
    desk.failures = 0
    const senior = promoted(job.tier)
    if (rank(senior) > rank(job.tier) && rank(senior) <= rank(desk.home) && !isAway(office, senior, now)) {
      // It turned out to be a job for someone senior, so that is what it is from here on.
      desk.job = { ...job, need: { ...job.need, grade: (rank(senior) + 1) as Grade }, tier: senior, why: 'stuck' }
    }
  }

  if (desk.job.tier !== desk.home && !hasRoom(office.models[desk.job.tier] ?? desk.job.tier, desk.context)) {
    const wanted = desk.job.tier
    desk.job = { ...desk.job, tier: desk.home, why: 'full', wanted, effort: undefined }
  }

  const { tier, need } = desk.job
  const effort = (desk.job.effort ??= desk.effort ?? effortFor(tier, need, desk.home, desk.homeEffort))
  if (tier === desk.home) {
    desk.out = { tier, managed: false }
    return { model: desk.homeModel, effort }
  }
  desk.out = { tier, managed: true }
  return { model: tier, effort }
}

/** One request on the books: who did it for how much, whom the person had picked, and what it would have cost there. */
export type Bill = { tier: Tier; spent: number; home: Tier; would: number }

/** Files a finished request: who remembers what now, and what goes on the books. */
export function file(office: Office, desk: Desk, reported: Usage, now: number): Bill {
  // A provider can have a name for a model that doesn't say which one it is. Then it is whoever was sent.
  const tier = tierOf(reported.model) ?? desk.out?.tier ?? desk.home
  const usage = tierOf(reported.model) ? reported : { ...reported, model: tier }
  office.models[tier] = usage.model
  // An organization can rule a model out. Claude Code then has the person's own do it, without a word.
  if (desk.out?.managed && desk.out.tier !== tier) takeOff(office, desk, now)
  desk.out = undefined
  desk.effort ??= desk.job?.effort
  const prompt = promptTokens(usage)
  if ((usage.ephemeral_1h_input_tokens ?? 0) > 0) desk.ttl = '1h'
  else if (usage.cache_creation_input_tokens > 0) desk.ttl = '5m'
  const until = now + (desk.ttl === '1h' ? 60 : 5) * 60_000
  const spent = costOf(usage)
  // Whoever was asked for by name is the person's own pick, and would have cost the same without a manager.
  const isAsked = desk.job?.why === 'asked'
  const would = isAsked ? spent : wouldHaveCost(desk, usage, tier, now)

  // A prompt much shorter than the last one means the conversation was compacted: nobody else's cache fits it now.
  if (prompt < desk.context * 0.7) desk.memories = {}
  desk.context = prompt + usage.output_tokens
  desk.memories[tier] = { tokens: prompt, until }
  desk.homeMemory = { tokens: prompt, until }
  return { tier, spent, home: isAsked ? tier : desk.home, would }
}

/**
 * What compacting the conversation cost. Claude Code asks the conversation's own model for the summary, whoever did
 * the work, so that model may have to read all of it for the first time.
 */
export function fileCompaction(desk: Desk, usage: Omit<Usage, 'model'>, now: number): Bill {
  const model = desk.id === MAIN ? desk.homeModel : (desk.job?.tier ?? desk.homeModel)
  const tier = tierOf(model) ?? desk.home
  const written = usage.cache_creation_input_tokens
  const full = { ...usage, model, ephemeral_1h_input_tokens: desk.ttl === '1h' ? written : 0 }
  return { tier, spent: costOf(full), home: desk.home, would: wouldHaveCost(desk, full, tier, now) }
}

/** The same request on the person's own model. Wherever its cache is a matter of guessing, the guess is in its favour. */
function wouldHaveCost(desk: Desk, usage: Usage, tier: Tier, now: number): number {
  const prompt = promptTokens(usage)
  const { tokens, until } = desk.homeMemory
  let read = usage.cache_read_input_tokens
  if (until > now) read = Math.max(read, Math.min(tokens, prompt))
  else if (tokens === 0 && tier !== desk.home) read = Math.max(read, prompt * SHARED)
  const written = usage.output_tokens / (rank(tier) < rank(desk.home) ? WRITES_MORE : 1)
  const price = ratesOf(tier === desk.home ? usage.model : desk.homeModel, prompt)
  const write = desk.ttl === '1h' ? price.write1h : price.write5m
  return ((prompt - read) * write + read * price.read + written * price.output) / 1e6
}
