import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { type Situation, assign, effortFor, estimate, hasRoom } from '../../plugin/engine/staff.ts'
import { type Grade, type Size, TIERS, type Tier, rank, tierFor, tierOf } from '../../plugin/engine/tiers.ts'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

const fresh = (grade: Grade, size: Size, more: Partial<Situation> = {}): Situation => ({
  need: { grade, size },
  home: 'opus',
  context: 30_000,
  memories: {},
  turns: 0,
  now: NOW,
  ttl: '1h',
  ...more,
})

const warm = (tokens: number) => ({ tokens, until: NOW + HOUR })

describe('who gets the job', () => {
  test('a new conversation goes to the cheapest Claude good enough', () => {
    assert.equal(assign(fresh(1, 'S')).tier, 'haiku')
    assert.equal(assign(fresh(2, 'M')).tier, 'sonnet')
    assert.equal(assign(fresh(3, 'L')).tier, 'opus')
  })

  test('nobody above the person’s own model, however hard the job', () => {
    const { tier, reason, wanted } = assign(fresh(4, 'L'))
    assert.deepEqual([tier, reason, wanted], ['opus', 'capped', 'fable'])
  })

  test('a small job late in a conversation stays with the one who was there', () => {
    const { tier, reason } = assign(fresh(2, 'S', { context: 140_000, memories: { opus: warm(140_000) }, turns: 5 }))
    assert.deepEqual([tier, reason], ['opus', 'briefed'])
  })

  test('Haiku reads so cheaply that a quick question can go to it even then', () => {
    const { tier, reason } = assign(fresh(1, 'S', { context: 140_000, memories: { opus: warm(140_000) }, turns: 5 }))
    assert.deepEqual([tier, reason], ['haiku', 'fits'])
  })

  test('once a cheaper Claude has caught up, it keeps the work', () => {
    const { tier } = assign(fresh(1, 'S', { context: 90_000, memories: { opus: warm(90_000), haiku: warm(88_000) }, turns: 6 }))
    assert.equal(tier, 'haiku')
  })

  test('a long conversation makes catching someone up worth it', () => {
    const at = (turns: number) => assign(fresh(2, 'M', { context: 120_000, memories: { opus: warm(120_000) }, turns })).tier
    assert.equal(at(0), 'opus')
    assert.equal(at(12), 'sonnet')
  })

  test('a memory that has expired is worth nothing', () => {
    const cold = { tokens: 140_000, until: NOW - 1 }
    assert.equal(assign(fresh(1, 'S', { context: 140_000, memories: { opus: cold } })).tier, 'haiku')
  })

  test('someone who is away is passed over', () => {
    assert.equal(assign(fresh(1, 'S', { away: ['haiku'] })).tier, 'sonnet')
    assert.equal(assign(fresh(1, 'S', { away: ['haiku', 'sonnet', 'opus'] })).tier, 'opus', 'the person’s own model is always an option')
  })

  test('where Haiku is an older one, it is priced as that and spared what it can’t take', () => {
    const models = { haiku: 'us.anthropic.claude-haiku-4-5-20251001-v1:0' }
    const late = { context: 140_000, memories: { opus: warm(140_000) }, turns: 5 }
    assert.equal(assign(fresh(1, 'S', late)).tier, 'haiku')
    assert.equal(assign(fresh(1, 'S', { ...late, models })).tier, 'opus', 'reading in costs ten times as much')
    const long = { context: 190_000, memories: {}, turns: 5 }
    assert.deepEqual(assign(fresh(1, 'S', { ...long, models })), { tier: 'sonnet', reason: 'full', wanted: 'haiku' })
    assert.equal(assign(fresh(1, 'S', { ...long, models: { haiku: 'claude-haiku-5-5' } })).tier, 'haiku')
    assert.equal(assign(fresh(1, 'S', long)).tier, 'sonnet', 'until it has shown which one it is')
  })

  test('whatever the situation: good enough, never above the ceiling, never dearer than either end', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const one = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!
    for (let i = 0; i < 5000; i++) {
      const context = Math.floor(random() * 400_000)
      const on = fresh(one([1, 2, 3, 4] as const), one(['S', 'M', 'L'] as const), {
        home: one(TIERS),
        context,
        memories: Object.fromEntries(TIERS.filter(() => random() < 0.5).map(tier => [tier, { tokens: random() * context, until: NOW + one([-1, 1]) * HOUR }])),
        turns: Math.floor(random() * 40),
        ttl: one(['5m', '1h'] as const),
        models: { haiku: one(['claude-haiku-4-5', 'claude-haiku-5-5']) },
      })
      const { tier } = assign(on)
      const floor = Math.min(on.need.grade - 1, rank(on.home))
      assert.ok(rank(tier) >= floor && rank(tier) <= rank(on.home))
      const canTake = (other: Tier) => other === on.home || hasRoom(on.models![other] ?? other, context + 25_000)
      assert.ok(tier === on.home || hasRoom(on.models![tier] ?? tier, context))
      for (const other of [TIERS[floor]!, on.home].filter(canTake)) assert.ok(estimate(tier, on) <= estimate(other, on))
    }
  })
})

describe('how long they get to think', () => {
  test('someone standing in for a stronger Claude gets a step more, up to high', () => {
    assert.equal(effortFor('sonnet', { grade: 2, size: 'M' }, 'opus', 'medium'), 'high')
    assert.equal(effortFor('sonnet', { grade: 2, size: 'M' }, 'opus', 'low'), 'medium')
    assert.equal(effortFor('sonnet', { grade: 2, size: 'M' }, 'opus', 'max'), 'high')
  })

  test('errands stay quick', () => {
    assert.equal(effortFor('haiku', { grade: 1, size: 'S' }, 'opus', 'medium'), 'medium')
    assert.equal(effortFor('haiku', { grade: 1, size: 'S' }, 'opus', 'max'), 'medium')
    assert.equal(effortFor('sonnet', { grade: 1, size: 'S' }, 'opus', 'medium'), 'low', 'covering for Haiku is no stretch')
  })

  test('your own model thinks as hard as you set, and less on jobs beneath it', () => {
    assert.equal(effortFor('opus', { grade: 3, size: 'M' }, 'opus', 'medium'), 'medium')
    assert.equal(effortFor('opus', { grade: 3, size: 'M' }, 'opus', 'max'), 'max')
    assert.equal(effortFor('opus', { grade: 2, size: 'S' }, 'opus', 'max'), 'medium')
    assert.equal(effortFor('opus', { grade: 1, size: 'S' }, 'opus', 'medium'), 'low')
  })

  test('a job that wants someone better than anyone here gets at least high', () => {
    assert.equal(effortFor('sonnet', { grade: 3, size: 'M' }, 'sonnet'), 'high')
    assert.equal(effortFor('opus', { grade: 4, size: 'L' }, 'opus', 'xhigh'), 'xhigh')
  })

  test('nor does a hard job get less than you set, whoever does it', () => {
    assert.equal(effortFor('opus', { grade: 3, size: 'M' }, 'fable', 'max'), 'max')
    assert.equal(effortFor('opus', { grade: 3, size: 'M' }, 'fable', 'low'), 'high')
  })
})

test('a Claude is known by any provider’s spelling', () => {
  const ids: [string, Tier | undefined][] = [
    ['claude-haiku-5-5', 'haiku'],
    ['us.anthropic.claude-sonnet-5-6-v1:0', 'sonnet'],
    ['claude-opus-5-6[1m]', 'opus'],
    ['claude-mythos-5-2', 'fable'],
    ['gpt-9', undefined],
  ]
  for (const [id, tier] of ids) assert.equal(tierOf(id), tier)
  assert.equal(tierFor(3), 'opus')
})
