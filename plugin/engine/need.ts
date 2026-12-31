import type { Grade, Need, Size, Tier } from './tiers.ts'

/** A correction the person made with /promote or /demote. */
export type Lesson = { text: string; grade: Grade }

/**
 * Prompts that need no thought at all. Everything else goes to the judge: a word like "yes" can set off
 * one request or sixty, and only the conversation says which.
 */
const OBVIOUS: readonly [RegExp, Need][] = [
  [
    /^(ok(ay)?[,.\s]+|yes[,.\s]+|yep[,.\s]+|great[,.\s]+|now[,\s]+|please[,\s]+|and[,\s]+|then[,\s]+)*(git\s+)?(commit|push|pull|commit\s*(and|&|then|\+|,)?\s*push)(\s+(it|this|that|these|them|everything|all|now|please|the changes?|to (main|master|origin|remote)))*[\s.!]*$/i,
    { grade: 1, size: 'S' },
  ],
  [
    /^(ok(ay)?|thanks?|thank you|thx|ty|nice|great|perfect|cool|awesome|lgtm|looks good|sounds good|got it|good job|well done)([\s,!.]+(so much|a lot|thanks?|thank you|work|job|one))*[\s!.]*$/i,
    { grade: 1, size: 'S' },
  ],
]

/**
 * What the person typed. Claude Code hands a slash command over as tags, so `/review 12` arrives as
 * `<command-name>/review</command-name>\n<command-args>12</command-args>`.
 */
export function typed(text: string): string {
  const name = /<command-name>\s*(\/[^<\s]+)\s*<\/command-name>/.exec(text)?.[1]
  if (!name) return text
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim()
  return args ? `${name} ${args}` : name
}

/** /delegate makes whoever answers it the lead: planning, splitting and checking is a senior's work. */
export const isDelegation = (request: string) => /^\/(middle-manager:)?delegate\b/.test(request)

/** The id of the subagent whose report this is, when a turn starts with one. */
export const reportFrom = (text: string) => /^\s*<task-notification>[\s\S]*?<task-id>([^<]+)<\/task-id>/.exec(text)?.[1]

/**
 * "Continue", "try again": after a turn that was cut off, that is still the same job. Claude Code says it too, in
 * more words, when a usage limit has reset.
 */
const GO_ON =
  /^\W*((ok(ay)?|please|now|yes|and)\W+)*(continue|go on|go ahead|carry on|keep going|proceed|resume|retry|(try )?again)(\W+(please|now|then))*\W*$|\bcontinue ((from )?where you left off\W*$|the task you were working on when\b)/i

export const saysGoOn = (text: string) => GO_ON.test(text)

/** "opus: fix the race" asks for someone by name. */
const BY_NAME = /^\s*(haiku|sonnet|opus|fable)\s*:\s*\S/i

export const askedFor = (text: string) => BY_NAME.exec(text)?.[1]?.toLowerCase() as Tier | undefined

export const obvious = (text: string): Need | undefined => {
  const line = text.trim()
  return line.length > 80 ? undefined : OBVIOUS.find(([pattern]) => pattern.test(line))?.[1]
}

/** What an approved plan asks for. */
export const carryOut = (plan: string) => `Carry out this plan:\n\n${plan}`

/** Claude Code says it like this too, when a plan starts a conversation of its own. */
const PLAN = /^(carry out|implement|execute|follow) (this|the|the following) plan\b/i
const HARD =
  /\b(race condition|deadlock|memory leak|flaky|intermittent(ly)?|root cause|heisenbug|segfault|data loss|corrupt(ed|ion|s)?|concurren(t|cy)|distributed|consensus|vulnerabilit(y|ies)|exploit|threat model|security (review|audit|hole|issue)|architect(ure)?|trade-?offs?|system design|design (a|an|the|our) .*(system|architecture|protocol|schema)|optimi[sz]e|performance|bottleneck|migrat(e|ion)|zero downtime|still (not|broken|fail(s|ing)?|wrong|doesn'?t|happening|the same)|(doesn'?t|didn'?t|not) work(ing)? (again|still|either)|no idea why|can'?t figure|makes no sense)\b/i
const BUILD =
  /\b(implement|build|create|add|write|make|refactor|fix|update|change|replace|convert|integrate|extend|support|remove|delete|test|tests|set ?up|hook up|wire|port|generate|document|style|redesign|move|split|extract)\b/i
const ASK =
  /^(what|where|which|who|when|why|how|is|are|was|were|do|does|did|can|could|should|would|will|has|have|explain|show|tell|list|find|check|summari[sz]e|describe|look|read|status)\b|\?\s*$/i
const SMALL =
  /\b(typo|rename|reword|wording|comment out|bump|version|lint|format(ting)?|indent(ation)?|spacing|import|log line|copy change|one[- ]liner)\b/i
const VAST =
  /\b(from scratch|entire (app|system|codebase|project|platform)|whole (app|system|codebase|project|platform)|rewrite everything|end[- ]to[- ]end (system|platform))\b/i

/** A guess from the words alone, for when the judge is off or didn't answer in time. */
export function guess(text: string): Need {
  const line = text.trim()
  const size: Size = line.length > 1200 ? 'L' : line.length > 200 ? 'M' : 'S'
  // Whatever it is about: the thinking has been done.
  if (PLAN.test(line)) return { grade: 2, size: size === 'S' ? 'M' : size }
  if (VAST.test(line) && BUILD.test(line)) return { grade: 4, size: 'L' }
  if (HARD.test(line)) return { grade: 3, size: size === 'S' ? 'M' : size }
  if (SMALL.test(line) && line.length < 160) return { grade: 1, size: 'S' }
  if (ASK.test(line) && !(BUILD.test(line) && line.length > 200)) return { grade: 1, size: 'S' }
  if (BUILD.test(line)) return { grade: 2, size: size === 'S' ? 'M' : size }
  return { grade: 2, size }
}

export const JUDGE = `You assign work inside a coding assistant. Read the request and answer with two characters: how strong a worker it needs, then how long the job is.

Worker
1: anyone. Questions, explanations, status checks, looking something up, git commands, running or starting things, renames, typos, formatting, config values, small wording or styling changes.
2: a solid engineer with a clear job. Building something that is described, following a written plan, writing tests or docs, fixing a bug whose cause is known or easy to find, ordinary refactors.
3: a senior engineer. A bug nobody understands, something already tried that still fails, choosing a design or architecture, concurrency, security, data loss, performance, a change that touches many parts at once.
4: the best there is, and rarely needed. A whole system from nothing, research-grade problems, long unattended work where a mistake is expensive.

Length
S: a few steps. M: about ten steps. L: many more.

Long is not the same as hard: carrying out a detailed plan is 2L.
Short is not the same as easy: writing new logic, however little, is never a 1.
Someone asking why it goes wrong wants the bug found, not something explained: judge the bug.
A short reply such as "yes", "go ahead" or "1" is judged by the work it sets off, which the assistant's last message shows.
A request that starts with / runs a saved skill. What the skill says to do may follow it: judge that work.
If you are torn between two workers, pick the stronger one.

First say in at most eight words what the work comes down to, such as "carry out a written plan", "find the bug behind a hang" or "look up a setting". Then give the two characters, for example 2M.`

const clip = (text: string, head: number, tail: number) =>
  text.length <= head + tail ? text : `${text.slice(0, head)}\n[...]\n${text.slice(-tail)}`

/** What the judge reads: past corrections, the end of the last answer, and the request. */
export function brief(request: string, lastAnswer: string, lessons: readonly Lesson[] = []): string {
  const parts: string[] = []
  if (lessons.length > 0) {
    const lines = lessons.map(lesson => `${lesson.grade}: ${clip(lesson.text.replace(/\s+/g, ' '), 160, 0)}`)
    parts.push(`<corrections_from_this_person>\n${lines.join('\n')}\n</corrections_from_this_person>`)
  }
  if (lastAnswer.trim()) parts.push(`<assistant_last_message>\n${clip(lastAnswer.trim(), 0, 900)}\n</assistant_last_message>`)
  parts.push(`<request>\n${clip(request.trim(), 1800, 700)}\n</request>`)
  return parts.join('\n\n')
}

/**
 * The shape of the judge's answer. Left to itself it explains some of them at length, and everyone waits for that.
 * With the two characters alone it takes any long request for a hard one, so it first says what the work is.
 */
export const VERDICT = {
  type: 'object',
  properties: {
    work: { type: 'string' },
    verdict: { type: 'string', enum: [1, 2, 3, 4].flatMap(grade => ['S', 'M', 'L'].map(size => `${grade}${size}`)) },
  },
  required: ['work', 'verdict'],
  additionalProperties: false,
}

function parse(reply: string): { work?: string; verdict?: string } {
  try {
    return JSON.parse(reply) ?? {}
  } catch {
    return {}
  }
}

/** Reads the judge's answer. Undefined if there is no verdict in it. */
export function verdict(reply: string): Need | undefined {
  const answer = parse(reply)
  const found = /^([1-4])([SML])$/.exec(answer.verdict ?? '')
  if (!found) return undefined
  const [grade, size] = [Number(found[1]) as Grade, found[2] as Size]
  // Ten steps is no errand. Where the judge called a job easy but long, it had mostly missed that it was a program.
  return { grade: grade === 1 && size !== 'S' ? 2 : grade, size, work: answer.work?.replace(/[\s\p{C}]+/gu, ' ').trim() }
}
