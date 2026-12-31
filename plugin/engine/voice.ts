import type { Desk } from './office.ts'
import { type Tier, nameOf } from './tiers.ts'

const LINES: Record<Tier, readonly string[]> = {
  haiku: ['Small job. Nobody senior needed.', 'Quick one.', 'The intern can handle this.'],
  sonnet: ['Clear job, known path.', 'Solid engineering work.', 'Straightforward build.'],
  opus: ['This one needs someone senior.', 'Hard enough for Opus.', 'Not a job for the juniors.'],
  fable: ['The hardest kind. Bringing in Fable.', 'Best person available.', 'No shortcuts on this one.'],
}

const thousands = (tokens: number) => `${Math.round(tokens / 1000)}K`

/** The same turn always gets the same line. */
const pick = (lines: readonly string[], seed: string) => {
  let hash = 0
  for (const letter of seed) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0
  return lines[hash % lines.length]!
}

const sentence = (work: string) => `${work[0]!.toUpperCase()}${work.slice(1).replace(/\.$/, '')}.`

/** Why this Claude is on the job, in one line. */
export function reasonFor(desk: Desk): string {
  const job = desk.job
  if (!job) return ''
  const who = nameOf(job.tier)
  switch (job.why) {
    case 'asked':
      return `You asked for ${who}.`
    case 'stuck':
      return `Three failures in a row. ${who} is taking over.`
    case 'refused':
      return `${nameOf(job.wanted)} isn't available. Back to ${who}.`
    case 'capped':
      return job.tier === 'fable' ? pick(LINES.fable, desk.turnId ?? '') : `Wants ${nameOf(job.wanted)}. You picked ${who}, so ${who} gets longer to think.`
    case 'away':
      return `${nameOf(job.wanted)} still isn't available. ${who} has it.`
    case 'full':
      return `This conversation is too long for ${nameOf(job.wanted)}. ${who} has it.`
    case 'briefed':
      return `${nameOf(job.wanted)} could do it, but reading ${thousands(desk.context)} of context first costs more.`
    case 'fits':
      return [job.need.work && sentence(job.need.work), pick(LINES[job.tier], desk.turnId ?? '')].filter(Boolean).join(' ')
  }
}
