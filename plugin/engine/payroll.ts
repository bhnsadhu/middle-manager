import type { Bill } from './office.ts'
import { TIERS, type Tier, nameOf } from './tiers.ts'

type ByTier = Partial<Record<Tier, number>>

export type Payroll = {
  since: number
  requests: ByTier
  paid: ByTier
  /** What the same work would have cost on the model the person had picked, by which one that was at the time. */
  would: ByTier
  decisions: number
  /** What the manager's own Haiku calls cost. */
  salary: number
}

export const newPayroll = (since: number): Payroll => ({ since, requests: {}, paid: {}, would: {}, decisions: 0, salary: 0 })

const add = (amounts: ByTier, tier: Tier, amount: number) => (amounts[tier] = (amounts[tier] ?? 0) + amount)
const total = (amounts: ByTier) => TIERS.reduce((sum, tier) => sum + (amounts[tier] ?? 0), 0)

export function pay(payroll: Payroll, bill: Bill): void {
  add(payroll.requests, bill.tier, 1)
  add(payroll.paid, bill.tier, bill.spent)
  add(payroll.would, bill.home, bill.would)
}

export const spent = (payroll: Payroll) => payroll.salary + total(payroll.paid)
export const saved = (payroll: Payroll) => total(payroll.would) - spent(payroll)

/** Whether handing work around has cost more than it saved, the manager's own pay aside. */
export const isCatchingUp = (payroll: Payroll) => total(payroll.paid) - total(payroll.would) >= 0.005

/** One payroll added to another. */
export function merge(a: Payroll, b: Payroll): Payroll {
  const sum = (x: ByTier, y: ByTier): ByTier => {
    const both = { ...x }
    for (const tier of TIERS) if (y[tier]) add(both, tier, y[tier])
    return both
  }
  return {
    since: Math.min(a.since, b.since),
    requests: sum(a.requests, b.requests),
    paid: sum(a.paid, b.paid),
    would: sum(a.would, b.would),
    decisions: a.decisions + b.decisions,
    salary: a.salary + b.salary,
  }
}

/** True for a value `merge` can take: what an earlier version stored may not be one. */
export const isPayroll = (value: unknown): value is Payroll => {
  const it = value as Payroll | undefined
  const isByTier = (part: unknown) => typeof part === 'object' && part !== null
  return typeof it?.since === 'number' && typeof it.salary === 'number' && [it.requests, it.paid, it.would].every(isByTier)
}

export const dollars = (amount: number) => (amount > 0 && amount < 0.005 ? '<$0.01' : `${amount < 0 ? '-' : ''}$${Math.abs(amount).toFixed(2)}`)

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** What it would have cost unmanaged, in words. */
export function alone({ would }: Payroll): string {
  const [home, another] = TIERS.filter(tier => would[tier])
  return `${home && !another ? `${nameOf(home)} alone` : 'Without a manager'}: ${dollars(total(would))}.`
}

export function slip(title: string, payroll: Payroll): string {
  const rows = TIERS.filter(tier => payroll.requests[tier]).map(tier => [
    nameOf(tier),
    plural(payroll.requests[tier]!, 'request'),
    dollars(payroll.paid[tier] ?? 0),
  ])
  if (payroll.decisions > 0) rows.push(['Manager', plural(payroll.decisions, 'decision'), dollars(payroll.salary)])
  if (rows.length === 0) return `${title}\nNobody has done any work yet.`
  rows.push(['Total', '', dollars(spent(payroll))])
  const widths = [0, 1, 2].map(column => Math.max(...rows.map(row => row[column]!.length)))
  const table = rows.map(row => `${row[0]!.padEnd(widths[0]!)}  ${row[1]!.padEnd(widths[1]!)}  ${row[2]!.padStart(widths[2]!)}`)
  const gain = saved(payroll)
  const share = total(payroll.would) > 0 ? ` (${Math.round((Math.abs(gain) / total(payroll.would)) * 100)}%)` : ''
  const outcome = gain >= 0 ? `Saved ${dollars(gain)}` : `The manager cost you ${dollars(-gain)}`
  return [title, ...table, `${alone(payroll)} ${outcome}${share}.`].join('\n')
}
