/** The four Claudes, cheapest first. */
export const TIERS = ['haiku', 'sonnet', 'opus', 'fable'] as const
export type Tier = (typeof TIERS)[number]

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** How strong a worker a job needs: 1 anyone, 2 a solid engineer, 3 a senior one, 4 the best there is. */
export type Grade = 1 | 2 | 3 | 4
/** How long the job runs: S a few requests, M about ten, L more. */
export type Size = 'S' | 'M' | 'L'
export type Need = { grade: Grade; size: Size }

export const rank = (tier: Tier) => TIERS.indexOf(tier)
export const tierFor = (grade: Grade): Tier => TIERS[grade - 1]!
export const weaker = (a: Tier, b: Tier) => (rank(a) <= rank(b) ? a : b)
export const stronger = (a: Tier, b: Tier) => (rank(a) >= rank(b) ? a : b)
export const promoted = (tier: Tier): Tier => TIERS[Math.min(rank(tier) + 1, TIERS.length - 1)]!

export const isMoreEffort = (a: Effort, b: Effort) => EFFORTS.indexOf(a) > EFFORTS.indexOf(b)
export const lessEffort = (a: Effort, b: Effort) => (EFFORTS.indexOf(a) <= EFFORTS.indexOf(b) ? a : b)
export const moreEffort = (a: Effort, b: Effort) => (EFFORTS.indexOf(a) >= EFFORTS.indexOf(b) ? a : b)
export const raised = (effort: Effort): Effort => EFFORTS[Math.min(EFFORTS.indexOf(effort) + 1, EFFORTS.length - 1)]!
export const isEffort = (value: unknown): value is Effort => EFFORTS.includes(value as Effort)

export const nameOf = (tier: Tier) => tier[0]!.toUpperCase() + tier.slice(1)

/** Which Claude a model id is, whatever the provider spells around it. Undefined for anything else. */
export function tierOf(model: string): Tier | undefined {
  const id = model.toLowerCase()
  if (id.includes('mythos')) return 'fable'
  return TIERS.find(tier => id.includes(tier))
}
