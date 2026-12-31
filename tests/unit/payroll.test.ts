import assert from 'node:assert/strict'
import { test } from 'node:test'

import { alone, dollars, isCatchingUp, isPayroll, merge, newPayroll, pay, saved, slip, spent } from '../../plugin/engine/payroll.ts'

const worked = () => {
  const payroll = newPayroll(1000)
  pay(payroll, { tier: 'haiku', spent: 0.01, home: 'opus', would: 0.2 })
  pay(payroll, { tier: 'opus', spent: 0.5, home: 'opus', would: 0.5 })
  payroll.decisions = 2
  payroll.salary = 0.001
  return payroll
}

test('the manager’s own cost comes out of the savings', () => {
  const payroll = worked()
  assert.ok(Math.abs(spent(payroll) - 0.511) < 1e-9)
  assert.ok(Math.abs(saved(payroll) - 0.189) < 1e-9)
})

test('two sessions’ books add up, whichever is older', () => {
  const total = merge(worked(), { ...worked(), since: 5 })
  assert.equal(total.since, 5)
  assert.deepEqual(total.requests, { haiku: 2, opus: 2 })
  assert.ok(Math.abs(spent(total) - 1.022) < 1e-9)
})

test('what an earlier version stored is checked before it is trusted', () => {
  assert.ok(isPayroll(worked()))
  for (const value of [undefined, null, {}, 'x', { since: 1 }, { ...worked(), would: 0.7 }]) assert.ok(!isPayroll(value))
})

test('the slip lines up, and admits a loss', () => {
  assert.equal(
    slip('This session', worked()),
    `This session
Haiku    1 request     $0.01
Opus     1 request     $0.50
Manager  2 decisions  <$0.01
Total                  $0.51
Opus alone: $0.70. Saved $0.19 (27%).`,
  )
  const loss = { ...worked(), would: { opus: 0.4 } }
  assert.match(slip('x', loss), /The manager cost you \$0\.11 \(28%\)\.$/)
  assert.equal(slip('x', newPayroll(0)), 'x\nNobody has done any work yet.')
})

test('a loss is put down to catching up only when it can be', () => {
  assert.ok(!isCatchingUp(worked()), 'there is no loss')
  assert.ok(isCatchingUp({ ...worked(), would: { opus: 0.4 } }))
  assert.ok(!isCatchingUp({ ...worked(), would: { opus: 0.51 }, salary: 0.02 }), 'the loss is all the manager’s pay')
  assert.ok(!isCatchingUp(newPayroll(0)))
})

test('savings are against the model you had picked, and never against one you had not', () => {
  const mixed = merge(worked(), { ...newPayroll(0), would: { sonnet: 0.1 } })
  assert.equal(alone(worked()), 'Opus alone: $0.70.')
  assert.equal(alone(mixed), 'Without a manager: $0.80.')
})

test('less than a cent is not nothing', () => {
  assert.deepEqual([0, 0.0004, 0.05, 12.3456, -0.2].map(dollars), ['$0.00', '<$0.01', '$0.05', '$12.35', '-$0.20'])
})
