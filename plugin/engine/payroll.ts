import type { Bill } from './office.ts'
import { TIERS, type Tier, nameOf } from './tiers.ts'

export type Payroll = {
  since: number
  requests: Partial<Record<Tier, number>>
  paid: Partial<Record<Tier, number>>
  /** What the person's own model would have cost for the same work. */
  would: number
  decisions: number
  /** What the manager's own Haiku calls cost. */
  salary: number
}

export const newPayroll = (since: number): Payroll => ({ since, requests: {}, paid: {}, would: 0, decisions: 0, salary: 0 })

export function pay(payroll: Payroll, bill: Bill): void {
  payroll.requests[bill.tier] = (payroll.requests[bill.tier] ?? 0) + 1
  payroll.paid[bill.tier] = (payroll.paid[bill.tier] ?? 0) + bill.spent
  payroll.would += bill.would
}

export const spent = (payroll: Payroll) => payroll.salary + TIERS.reduce((sum, tier) => sum + (payroll.paid[tier] ?? 0), 0)
export const saved = (payroll: Payroll) => payroll.would - spent(payroll)

/** One payroll added to another. */
export function merge(a: Payroll, b: Payroll): Payroll {
  const sum = (x: Partial<Record<Tier, number>>, y: Partial<Record<Tier, number>>) =>
    Object.fromEntries(TIERS.flatMap(tier => (x[tier] || y[tier] ? [[tier, (x[tier] ?? 0) + (y[tier] ?? 0)]] : [])))
  return {
    since: Math.min(a.since, b.since),
    requests: sum(a.requests, b.requests),
    paid: sum(a.paid, b.paid),
    would: a.would + b.would,
    decisions: a.decisions + b.decisions,
    salary: a.salary + b.salary,
  }
}

/** True for a value `merge` can take: what an earlier version stored may not be one. */
export const isPayroll = (value: unknown): value is Payroll => {
  const it = value as Payroll | undefined
  return typeof it?.since === 'number' && typeof it.would === 'number' && typeof it.salary === 'number' && !!it.paid && !!it.requests
}

export const dollars = (amount: number) => (amount > 0 && amount < 0.005 ? '<$0.01' : `${amount < 0 ? '-' : ''}$${Math.abs(amount).toFixed(2)}`)

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

export function slip(title: string, payroll: Payroll, home: string): string {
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
  const share = payroll.would > 0 ? ` (${Math.round((Math.abs(gain) / payroll.would) * 100)}%)` : ''
  const verdict =
    gain >= 0
      ? `${home} alone: ${dollars(payroll.would)}. Saved ${dollars(gain)}${share}.`
      : `${home} alone: ${dollars(payroll.would)}. The manager cost you ${dollars(-gain)}${share}.`
  return [title, ...table, verdict].join('\n')
}
