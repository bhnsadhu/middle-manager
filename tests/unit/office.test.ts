import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { MAIN, STUCK_AFTER, arrive, catchUp, file, fileCompaction, give, isAway, isTurnedDown, newDesk, openOffice, send } from '../../plugin/engine/office.ts'
import { type Usage, costOf, ratesOf } from '../../plugin/engine/prices.ts'
import { WRITES_MORE } from '../../plugin/engine/staff.ts'

const NOW = 1_800_000_000_000
const OPUS = 'claude-opus-5-6'
const step = (turnId: string, model = OPUS) => ({ turnId, model, effort: 'medium' as const })

const used = (model: string, read: number, written: number, output = 500): Usage => ({
  model,
  input_tokens: 0,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: written,
  ephemeral_1h_input_tokens: written,
})

const setUp = () => {
  const office = openOffice()
  const desk = newDesk(MAIN, OPUS, 'this conversation')
  office.desks.set(MAIN, desk)
  return { office, desk }
}

describe('when a model refuses', () => {
  test('the turn goes back to the person’s model, and then to Claude Code', () => {
    const { office, desk } = setUp()
    arrive(desk, step('a'))
    give(office, desk, { grade: 1, size: 'S' }, NOW)
    assert.equal(send(office, desk, step('a'), NOW).model, 'haiku')
    // No answer was filed, so this is Claude Code asking again on its first fallback.
    assert.equal(send(office, desk, step('a', 'claude-opus-5-5'), NOW).model, OPUS)
    assert.equal(desk.job?.why, 'refused')
    assert.ok(isAway(office, 'haiku', NOW))
    assert.deepEqual(send(office, desk, step('a', 'claude-opus-5'), NOW), {})
  })

  test('somebody else answering counts as a refusal, a name nobody knows doesn’t', () => {
    for (const [model, isRefusal] of [[OPUS, true], ['arn:aws:bedrock:us-east-1:1:application-inference-profile/x1', false]] as const) {
      const { office, desk } = setUp()
      arrive(desk, step('a'))
      give(office, desk, { grade: 1, size: 'S' }, NOW)
      send(office, desk, step('a'), NOW)
      const { tier, spent } = file(office, desk, used(model, 0, 20_000), NOW)
      assert.equal(isAway(office, 'haiku', NOW), isRefusal)
      assert.equal(desk.job?.tier, isRefusal ? 'opus' : 'haiku')
      assert.equal(tier, isRefusal ? 'opus' : 'haiku')
      assert.equal(spent, costOf(used(isRefusal ? OPUS : 'haiku', 0, 20_000)))
    }
  })

  test('an interrupted request is not taken for a refusal', () => {
    const { office, desk } = setUp()
    arrive(desk, step('a'))
    give(office, desk, { grade: 1, size: 'S' }, NOW)
    send(office, desk, step('a'), NOW)
    arrive(desk, step('b'))
    give(office, desk, { grade: 1, size: 'S' }, NOW)
    assert.equal(send(office, desk, step('b'), NOW).model, 'haiku')
  })
})

test('failures in a row promote one step at a time, up to the person’s own model', () => {
  const { office, desk } = setUp()
  arrive(desk, step('a'))
  give(office, desk, { grade: 1, size: 'M' }, NOW)
  const seen: unknown[] = []
  for (let round = 0; round < 4; round++) {
    const sent = send(office, desk, step('a'), NOW)
    seen.push([sent.model, sent.effort])
    file(office, desk, used(`claude-${sent.model}-5-6`, 0, 20_000), NOW)
    desk.failures = STUCK_AFTER
  }
  assert.deepEqual(seen, [['haiku', 'medium'], ['sonnet', 'medium'], [OPUS, 'medium'], [OPUS, 'medium']])
})

test('a conversation that outgrows someone in the middle of a job goes to the person’s own model', () => {
  const { office, desk } = setUp()
  arrive(desk, step('a'))
  give(office, desk, { grade: 1, size: 'S' }, NOW)
  assert.equal(send(office, desk, step('a'), NOW).model, 'haiku')
  file(office, desk, used('claude-haiku-4-5', 0, 159_000), NOW)
  assert.equal(send(office, desk, step('a'), NOW).model, 'haiku')
  file(office, desk, used('claude-haiku-4-5', 159_000, 9_000), NOW)
  assert.deepEqual(send(office, desk, step('a'), NOW), { model: OPUS, effort: 'medium' }, 'the effort is the one the turn began with')
  assert.deepEqual([desk.job?.why, desk.job?.wanted], ['full', 'haiku'])
})

test('switching models in the middle of a turn moves the ceiling', () => {
  const { office, desk } = setUp()
  arrive(desk, step('a'))
  give(office, desk, { grade: 3, size: 'M' }, NOW)
  assert.equal(send(office, desk, step('a'), NOW).model, OPUS)
  file(office, desk, used(OPUS, 0, 20_000), NOW)
  arrive(desk, step('a', 'claude-sonnet-5-6'))
  assert.equal(send(office, desk, step('a', 'claude-sonnet-5-6'), NOW).model, 'claude-sonnet-5-6')
})

test('a turn that comes with a model of its own is left alone', () => {
  const { office, desk } = setUp()
  arrive(desk, step('a', 'claude-sonnet-5-6'), OPUS)
  give(office, desk, { grade: 1, size: 'S' }, NOW)
  assert.deepEqual(send(office, desk, step('a', 'claude-sonnet-5-6'), NOW), {})
  arrive(desk, step('b'), OPUS)
  assert.equal(send(office, desk, step('b'), NOW).model, 'haiku')
})

test('a subagent a setting put on another model is left alone', () => {
  const { office } = setUp()
  const desk = newDesk('a1', OPUS, 'look around')
  give(office, desk, { grade: 1, size: 'S' }, NOW)
  arrive(desk, step('x', 'claude-fable-5-2'))
  assert.deepEqual(send(office, desk, step('x', 'claude-fable-5-2'), NOW), {})
})

test('a call that was turned down is told from one that failed', () => {
  for (const text of [
    "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).",
    'Permission to use Bash with command touch made-0 has been denied.',
    'Permission for this action was denied by the Claude Code auto mode classifier. Reason: it deletes files',
    'PreToolUse:Bash hook error: [./check.sh]: not that one\n',
    "touch in '/work/file-0' needs approval. The path is inside the working directories for this session",
    "Claude requested permissions to use WebFetch, but you haven't granted it yet.",
    'User chose to stay in plan mode and continue planning',
    'User rejected the tool call. Please acknowledge this and suggest alternative approaches.',
    'Denied by user',
    'Aborted',
    'Claude requested permissions to write to C:\\Users\\ME~1\\file-3, which contains a suspicious Windows path pattern that requires manual approval.',
    '[Request interrupted by user for tool use]',
  ])
    assert.ok(isTurnedDown(text), text)
  for (const text of [
    'Exit code 1\ncp: /etc/hosts: Permission denied',
    'Exit code 1\n ! [rejected] main -> main (fetch first)',
    'Exit code 130\nThe build was interrupted',
    'String to replace not found in file.\nString: the user',
  ])
    assert.ok(!isTurnedDown(text), text)
})

describe('the books', () => {
  test('work the person’s own model did costs what it would have cost anyway', () => {
    const { office, desk } = setUp()
    for (const usage of [used(OPUS, 0, 40_000), used(OPUS, 40_000, 3_000), used(OPUS, 43_000, 9_000, 2_000)]) {
      const { spent, would } = file(office, desk, usage, NOW)
      assert.ok(Math.abs(spent - would) < 1e-9)
    }
  })

  test('a cheaper Claude’s catching up is charged, and the saving is against a warm cache', () => {
    const { office, desk } = setUp()
    file(office, desk, used(OPUS, 0, 100_000), NOW)
    const bill = file(office, desk, used('claude-sonnet-5-6', 0, 102_000), NOW + 60_000)
    const opus = ratesOf(OPUS, 102_000)
    assert.equal(bill.spent, costOf(used('claude-sonnet-5-6', 0, 102_000)))
    assert.ok(Math.abs(bill.would - (100_000 * opus.read + 2_000 * opus.write1h + (500 / WRITES_MORE) * opus.output) / 1e6) < 1e-9)
    assert.ok(bill.spent > bill.would, 'this switch lost money, and the books say so')
  })

  test('a resumed conversation is assumed to be cached already', () => {
    const { office, desk } = setUp()
    catchUp(desk, 80_000, NOW)
    const { would } = file(office, desk, used('claude-haiku-5-5', 0, 81_000), NOW)
    const opus = ratesOf(OPUS, 81_000)
    assert.ok(Math.abs(would - (80_000 * opus.read + 1_000 * opus.write1h + (500 / WRITES_MORE) * opus.output) / 1e6) < 1e-9)
  })

  test('someone new on a first request isn’t credited with a cold start your own model would not have had', () => {
    const { office, desk } = setUp()
    const { would } = file(office, desk, used('claude-haiku-5-5', 0, 30_000), NOW)
    const opus = ratesOf(OPUS, 30_000)
    assert.ok(Math.abs(would - (12_000 * opus.read + 18_000 * opus.write1h + (500 / WRITES_MORE) * opus.output) / 1e6) < 1e-9)
  })

  test('a cheaper Claude’s extra words are not something your own model would have written', () => {
    for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-6']) {
      const { office, desk } = setUp()
      catchUp(desk, 50_000, NOW)
      const { would } = file(office, desk, used(model, 50_000, 0, 1000 * WRITES_MORE), NOW)
      const opus = ratesOf(OPUS, 50_000)
      assert.ok(Math.abs(would - (50_000 * opus.read + 1000 * opus.output) / 1e6) < 1e-9)
    }
  })

  test('a Claude you name yourself is no gain and no loss', () => {
    const { office, desk } = setUp()
    arrive(desk, step('a'))
    give(office, desk, { grade: 1, size: 'S' }, NOW, 'fable')
    const { spent, home, would } = file(office, desk, used('claude-fable-5-2', 0, 30_000), NOW)
    assert.equal(would, spent)
    assert.equal(home, 'fable', 'the receipt doesn’t say Opus alone would have cost that')
  })

  test('compacting is your own model’s job, and having to read what it never saw is on the bill', () => {
    const { office, desk } = setUp()
    file(office, desk, used(OPUS, 0, 40_000), NOW)
    file(office, desk, used('claude-sonnet-5-6', 0, 100_000), NOW)
    const { model: _, ...usage } = used(OPUS, 40_000, 61_000, 3_000)
    const bill = fileCompaction(desk, usage, NOW)
    const opus = ratesOf(OPUS, 101_000)
    assert.equal(bill.tier, 'opus')
    assert.ok(Math.abs(bill.spent - (40_000 * opus.read + 61_000 * opus.write1h + 3_000 * opus.output) / 1e6) < 1e-9)
    assert.ok(Math.abs(bill.would - (100_000 * opus.read + 1_000 * opus.write1h + 3_000 * opus.output) / 1e6) < 1e-9)
  })

  test('a request that comes back too long is no refusal', () => {
    const { office, desk } = setUp()
    arrive(desk, step('a'))
    give(office, desk, { grade: 1, size: 'S' }, NOW)
    assert.equal(send(office, desk, step('a'), NOW).model, 'haiku')
    catchUp(desk, undefined, NOW)
    assert.equal(send(office, desk, step('a'), NOW).model, 'haiku')
    assert.ok(!isAway(office, 'haiku', NOW))
  })

  test('compacting makes everyone forget', () => {
    const { office, desk } = setUp()
    file(office, desk, used(OPUS, 0, 100_000), NOW)
    catchUp(desk, undefined, NOW)
    assert.deepEqual(desk.memories, {})
    assert.equal(desk.context, 0)
  })

  test('Haiku’s price goes up past 100K tokens, cached ones included', () => {
    const long = costOf({ ...used('claude-haiku-5-5', 100_000, 1_000, 0), ephemeral_1h_input_tokens: 0 })
    assert.equal(long, (100_000 * 0.05 + 1_000 * 0.625) / 1e6)
    const short = costOf({ ...used('claude-haiku-5-5', 99_000, 1_000, 0), ephemeral_1h_input_tokens: 0 })
    assert.equal(short, (99_000 * 0.01 + 1_000 * 0.125) / 1e6)
  })
})
