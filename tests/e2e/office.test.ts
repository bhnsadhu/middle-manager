import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { tierOf } from '../../plugin/engine/tiers.ts'
import { type Api, type Sent, startApi } from './api.ts'
import { converse, machine } from './claude.ts'

/** "haiku medium" for each request of a kind, in order. */
const who = (api: Api, kind: Sent['kind'] = 'main') =>
  api.sent.filter(request => request.kind === kind).map(({ model, effort }) => `${tierOf(model)} ${effort}`)

describe('real Claude Code, scripted API', { concurrency: 6 }, () => {
  test('each prompt goes to the Claude it needs, and nobody re-reads what they still remember', async () => {
    await using api = await startApi()
    const { log } = await converse(api.url, ['what is this repo [[1S]]', 'build the parser [[2M]] [[tools:2]]', 'why does it deadlock [[3M]]', 'and what is this file [[1S]]'])
    assert.deepEqual(who(api), ['haiku medium', 'sonnet high', 'sonnet high', 'sonnet high', 'opus medium', 'haiku medium'])
    assert.match(log, /the prompt: "do as it says", judged 2M, given to Sonnet, fits/)
    const [first, last] = [api.sent.find(r => r.kind === 'main')!, api.sent.findLast(r => r.kind === 'main')!]
    assert.equal(last.read, first.read + first.written, 'Haiku reads its first prompt back from the cache')
  })

  test('the payroll agrees with what Claude Code says the session cost', async () => {
    await using api = await startApi()
    const prompts = ['what is this [[1S]]', 'build it [[2M]] [[tools:3]] [[agent:Explore:1S]]', '/compact', 'why does it deadlock [[3M]] [[tools:1]]', '/payroll']
    const { answers, cost } = await converse(api.url, prompts)
    assert.deepEqual(who(api, 'compaction'), ['opus medium'], 'the session’s own model compacts, though Haiku and Sonnet did the work')
    const total = Number(/Total\s+\$([\d.]+)/.exec(answers.at(-1)!)![1])
    assert.ok(Math.abs(total - cost) < 0.006, `payroll says ${total}, Claude Code says ${cost}`)
  })

  test('a loss comes with its reason once somebody had to catch up', async () => {
    await using api = await startApi()
    const { answers } = await converse(api.url, ['why does it deadlock [[3M]]', '/payroll', 'build it all [[2L]]', 'what is this [[1S]]', '/payroll'])
    assert.deepEqual(who(api), ['opus medium', 'sonnet high', 'haiku medium'])
    assert.match(answers[1]!, /The manager cost you <\$0\.01 \(0%\)\.\n\nEstimates/)
    assert.match(answers[4]!, /The manager cost you \$0\.0\d \(\d+%\)\.\n\nEach Claude that joins has to read/)
  })

  for (const [what, refuse] of [['you can’t use', { haiku: 404, sonnet: 403 }], ['whose limit is reached', { sonnet: 429 }]] as const) {
    test(`a Claude ${what} is replaced in the same turn and left alone afterwards`, async () => {
      await using api = await startApi({ refuse })
      const { answers } = await converse(api.url, ['build it [[2M]]', 'and this [[2M]]'])
      assert.match(answers.join(), /opus.*opus/)
      assert.equal(api.sent.filter(r => r.kind === 'main' && r.status !== 200).length, 1)
    })
  }

  test('the band doesn’t name a Claude your organization has ruled out', async () => {
    await using api = await startApi()
    const files = { '.claude/settings.json': '{ "availableModels": ["opus"] }' }
    const { answers } = await converse(api.url, ['what is this [[1S]]', '/manager', 'what is that [[1S]]', '/manager'], { files })
    assert.deepEqual(who(api), ['opus medium', 'opus low'])
    assert.match(answers[1]!, /Opus, .*Haiku isn't available\. Back to Opus/)
    assert.match(answers[3]!, /Opus, .*Haiku still isn't available\. Opus has it/)
  })

  test('where Haiku still is the 4.5, it gets no conversation that is too long for it', async () => {
    await using api = await startApi()
    const files = { '.claude/settings.json': '{ "env": { "ANTHROPIC_DEFAULT_HAIKU_MODEL": "claude-haiku-4-5" } }' }
    const log = 'worker 3: ok\n'.repeat(48_000)
    const { answers } = await converse(api.url, ['what is this [[1S]]', `${log} why does it end here [[3M]]`, 'what is a worker [[1S]]', '/manager'], { files })
    assert.deepEqual(who(api), ['haiku undefined', 'opus medium', 'opus low'])
    assert.match(answers.at(-1)!, /This conversation is too long for Haiku\. Opus has it/)
  })

  test('a subagent whose Claude reaches its limit carries on with yours', async () => {
    await using api = await startApi({ refuse: { sonnet: 429 } })
    await converse(api.url, ['split this up [[3M]] [[agent:general-purpose:2M]]', 'build it [[2M]]'])
    assert.deepEqual(who(api, 'agent'), ['sonnet high', 'opus medium'])
    assert.ok(who(api).every(name => name === 'opus medium'), 'and the next prompt doesn’t try Sonnet again')
  })

  test('when your own model can’t answer either, nobody is left out for it', async () => {
    await using api = await startApi({ refuse: { haiku: 429, sonnet: 429, opus: 429 } })
    await converse(api.url, ['implement the login page', 'implement the logout page'])
    assert.deepEqual(who(api), ['sonnet high', 'opus medium', 'sonnet high', 'opus medium'])
  })

  test('a request you interrupt goes to nobody else, and “continue” is still the same job', async () => {
    await using api = await startApi()
    const interruptWhen = () => api.sent.some(({ kind }) => kind === 'main')
    await converse(api.url, ['build it [[2M]] [[slow:1500]]', 'continue', 'continue'], { interruptWhen })
    assert.deepEqual(who(api), ['sonnet high', 'sonnet high', 'haiku medium'])
    assert.equal(who(api, 'judge').length, 2, 'after a turn that was finished, it is a new one')
  })

  test('without Haiku the manager guesses, and asks it only once', async () => {
    await using api = await startApi({ refuse: { haiku: 404 } })
    await converse(api.url, ['what is this?', 'implement the login page', 'there is a race condition in the queue'])
    assert.deepEqual(who(api), ['sonnet low', 'sonnet high', 'opus medium'])
    assert.equal(who(api, 'judge').length, 1)
  })

  for (const judge of ['errors', 'hangs'] as const) {
    test(`when the judge ${judge}, the manager guesses`, async () => {
      await using api = await startApi({ judge })
      await converse(api.url, ['what does this do?', 'implement the login page'])
      assert.deepEqual(who(api), ['haiku medium', 'sonnet high'])
      assert.equal(who(api, 'judge').length, judge === 'hangs' ? 1 : 2, 'a judge that is too slow gets a rest')
    })
  }

  test('auto mode’s safety check goes along, whoever gets the job', async () => {
    await using api = await startApi()
    await converse(api.url, ['what is this [[1S]]', 'build it [[2M]] [[tools:1]] [[agent:Explore:1S]]', 'why does it deadlock [[3M]]', 'design a database [[4L]]'], { mode: 'auto', model: 'fable' })
    const jobs = api.sent.filter(({ kind }) => kind === 'main' || kind === 'agent')
    assert.equal(new Set(jobs.map(({ model }) => model)).size, 4, 'all four Claudes had a turn')
    assert.deepEqual(jobs.filter(({ isGuarded }) => !isGuarded), [])
  })

  test('three failures in a row bring in someone more senior', async () => {
    await using api = await startApi()
    await converse(api.url, ['run the build [[1S]] [[fail:4]]', 'what is this [[1S]]'])
    assert.deepEqual(who(api), ['haiku medium', 'haiku medium', 'haiku medium', 'sonnet medium', 'sonnet medium', 'haiku medium'])
  })

  test('calls that were turned down are nobody’s failure', async () => {
    await using api = await startApi()
    await converse(api.url, ['make some files [[1S]] [[ask:4]]'], { mode: 'default' })
    assert.deepEqual(who(api), Array(5).fill('haiku medium'), api.sent.at(-1)!.said)
  })

  test('subagents are staffed one by one, except where a model was named', async () => {
    await using api = await startApi()
    const files = {
      '.claude/agents/plain.md': '---\nname: plain\ndescription: Names no model\n---\nWork.',
      '.claude/agents/pinned.md': '---\nname: pinned\ndescription: Names a model\nmodel: sonnet\n---\nWork.',
    }
    await converse(api.url, ['[[3M]] [[agent:Explore:1S]] [[agent:general-purpose:2M]] [[agent:Explore:1S:opus]] [[agent:plain:1S]] [[agent:pinned:1S]]'], { files })
    const by = (piece: number) => api.sent.find(r => r.kind === 'agent' && r.prompt.includes(`piece ${piece} `))!
    assert.deepEqual([1, 2, 3, 4, 5].map(piece => tierOf(by(piece).model)), ['haiku', 'sonnet', 'opus', 'opus', 'sonnet'])
  })

  test('a subagent’s report goes back to whoever led the job', async () => {
    await using api = await startApi()
    await converse(api.url, ['split this up [[3M]] [[agent:Explore:1S]] [[slow:2500]]', 'what time is it [[1S]]'], { isImpatient: true })
    assert.deepEqual(who(api).slice(-2), ['haiku medium', 'opus medium'])
  })

  test('/delegate puts a senior in charge', async () => {
    await using api = await startApi()
    await converse(api.url, ['/delegate tidy the docs [[1S]] [[agent:general-purpose:1S]]'])
    assert.equal(who(api)[0], 'opus medium')
    assert.equal(who(api, 'agent')[0], 'haiku medium')
  })

  test('a name in front of the prompt settles it, above the ceiling too', async () => {
    await using api = await startApi()
    await converse(api.url, ['sonnet: what is this', 'fable: what is this'])
    assert.deepEqual(who(api), ['sonnet high', 'fable medium'])
    assert.equal(who(api, 'judge').length, 0)
  })

  test('nobody above the session’s own model is brought in, but it gets longer to think', async () => {
    await using api = await startApi()
    await converse(api.url, ['why does it deadlock [[3M]]', 'rewrite the kernel [[4L]]'], { model: 'sonnet' })
    assert.deepEqual(who(api), ['sonnet high', 'sonnet high'])
  })

  test('/promote and /demote move the next prompt and teach the judge', async () => {
    await using api = await startApi()
    const { answers } = await converse(api.url, ['fix the flaky test [[1S]]', '/promote', 'again [[1S]]', '/demote', 'again [[2S]]', 'another [[1S]]'])
    assert.match(answers[1]!, /go to Sonnet/)
    assert.match(answers[3]!, /go to Haiku/)
    assert.deepEqual(who(api), ['haiku medium', 'sonnet high', 'haiku medium', 'haiku medium'])
    assert.match(api.sent.findLast(r => r.kind === 'judge')!.prompt, /2: fix the flaky test/)
  })

  test('a /promote you already had stays yours, and /manager promote does it', async () => {
    await using api = await startApi()
    const files = { '.claude/commands/promote.md': '---\ndescription: Goes live\n---\nPromote the build to production [[1S]]' }
    const { answers } = await converse(api.url, ['what is this [[1S]]', '/promote', '/manager promote', '/demote', '/payroll'], { files })
    assert.match(api.sent.findLast(r => r.kind === 'main')!.prompt, /Promote the build to production/)
    assert.match(answers[1]!, /^Answered by/)
    assert.match(answers[2]!, /go to Sonnet/)
    assert.match(answers[3]!, /Haiku had that one/)
    assert.match(answers[4]!, /This session/)
  })

  test('/promote says so when there is nobody more senior', async () => {
    await using api = await startApi()
    const { answers } = await converse(api.url, ['/promote', 'design it [[3M]]', '/promote'])
    assert.equal(answers[0], 'middle-manager: Nobody to promote yet.')
    assert.match(answers[2]!, /nobody here is more senior\. \/model fable raises the ceiling/)
  })

  test('a skill that names its own model keeps it', async () => {
    await using api = await startApi()
    const files = { '.claude/skills/pin/SKILL.md': '---\nname: pin\ndescription: Pinned\nmodel: sonnet\neffort: high\n---\nDo the pinned thing.' }
    await converse(api.url, ['/pin', 'what is this [[1S]]'], { files })
    assert.deepEqual(who(api), ['sonnet high', 'haiku medium'])
  })

  test('the judge reads what a skill says to do', async () => {
    await using api = await startApi()
    const files = { '.claude/skills/hunt/SKILL.md': '---\nname: hunt\ndescription: Hunt\n---\nFind the race condition. [[3M]]' }
    await converse(api.url, ['/hunt the queue'], { files })
    assert.match(api.sent[0]!.prompt, /\/hunt the queue[\s\S]*Find the race condition/)
    assert.deepEqual(who(api), ['opus medium'])
  })

  test('planning is senior work', async () => {
    await using api = await startApi()
    await converse(api.url, ['add a button [[1S]]'], { mode: 'plan' })
    assert.deepEqual(who(api), ['opus medium'])
  })

  test('once you approve a plan, building it is another job', async () => {
    await using api = await startApi()
    await converse(api.url, ['build it [[2M]] [[plan:2L]] [[tools:1]]'], { allows: () => true })
    assert.deepEqual(who(api), ['sonnet high', 'opus high', 'opus high', 'sonnet high', 'sonnet high'], 'the effort is the one the turn began with')
    assert.equal(who(api, 'judge').length, 2)
    assert.match(api.sent.findLast(r => r.kind === 'judge')!.prompt, /<request>\nCarry out this plan:\n\nDo it like this/)
    const [before, , , after] = api.sent.filter(r => r.kind === 'main')
    assert.equal(after!.read, before!.written, 'Sonnet reads the start of the turn back from the cache')
  })

  test('a plan you turn down stays with whoever wrote it', async () => {
    await using api = await startApi()
    await converse(api.url, ['build it [[2M]] [[plan:2L]] [[tools:1]]'], { allows: tool => tool !== 'ExitPlanMode' })
    assert.deepEqual(who(api), ['sonnet high', 'opus high', 'opus high', 'opus high', 'opus high'])
  })

  test('someone you asked for by name plans and builds', async () => {
    await using api = await startApi()
    await converse(api.url, ['opus: build it [[plan:2L]] [[tools:1]]'], { model: 'fable', allows: () => true })
    assert.deepEqual(who(api), Array(5).fill('opus high'))
  })

  test('with /model opusplan it is Claude Code that says who plans', async () => {
    await using api = await startApi()
    await converse(api.url, ['build it [[2M]] [[plan:2L]] [[tools:1]]', 'what is this [[1S]]'], { model: 'opusplan', allows: () => true })
    assert.deepEqual(who(api), ['sonnet medium', 'opus medium', 'opus medium', 'sonnet medium', 'sonnet medium', 'haiku medium'])
  })

  test('/manager off leaves every request alone, and on picks up again', async () => {
    await using api = await startApi()
    await converse(api.url, ['/manager off', 'what is this [[1S]]', '/manager on', 'what is this [[1S]]'])
    assert.deepEqual(who(api), ['opus medium', 'haiku medium'])
    assert.equal(who(api, 'judge').length, 1)
  })

  test('a cleared, compacted or resumed conversation is sized up afresh', async () => {
    await using api = await startApi()
    await using on = await machine()
    const { log } = await converse(api.url, ['design it [[3M]]', '/clear', 'what is this [[1S]]', '/compact', 'build it [[2M]]'], {}, on)
    await converse(api.url, ['what is this [[1S]]'], { args: ['--continue'] }, on)
    const judged = api.sent.filter(r => r.kind === 'judge')
    assert.doesNotMatch(judged[1]!.prompt, /assistant_last_message/, 'nothing of the cleared conversation is left')
    assert.match(judged[3]!.prompt, /assistant_last_message/, 'the resumed one still has its last answer')
    assert.doesNotMatch(log, /middle-manager: .*(skipped|refused|threw)/)
  })
})
