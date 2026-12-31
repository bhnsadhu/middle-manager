import type { EngineInterface, Register } from 'claude-code'

import { JUDGE, type Lesson, VERDICT, askedFor, brief, carryOut, guess, isDelegation, obvious, reportFrom, saysGoOn, typed, verdict } from '../engine/need.ts'
import { type Bill, type Desk, type Job, MAIN, arrive, callBack, catchUp, file, fileCompaction, give, isAway, isTurnedDown, newDesk, openOffice, send, sendAway, turnTo } from '../engine/office.ts'
import { type Payroll, alone, dollars, isCatchingUp, isPayroll, merge, newPayroll, pay, saved, slip, spent } from '../engine/payroll.ts'
import { costOf } from '../engine/prices.ts'
import { type Grade, type Need, type Tier, nameOf, promoted, rank, tierFor, tierOf } from '../engine/tiers.ts'
import { reasonFor } from '../engine/voice.ts'

const PLUGIN = 'middle-manager'
const PANE = PLUGIN
const JUDGE_TIMEOUT_MS = 4_000
/** A judge that ran out of time gets a rest, so a slow API costs one wait and not one per prompt. */
const JUDGE_REST_MS = 5 * 60_000
const LESSONS_KEPT = 24
const LESSONS_SHOWN = 8
const COLORS: Record<Tier, string> = { haiku: 'success', sonnet: 'suggestion', opus: 'claude', fable: 'merged' }

/** Built-in subagents that run on the session's model unless someone says otherwise. Any other names its own. */
const STAFFED = new Set(['general-purpose', 'Explore', 'Plan', 'claude'])

let office = openOffice()
let session: Payroll = newPayroll(0)
let unsaved: Payroll = newPayroll(0)
let isOn = true
let judgeRestsUntil = 0
let lessons: Lesson[] = []
/** The last request the manager placed, for /promote and /demote to be about. */
let placed = ''
/** Who /promote or /demote said should get the next prompt. */
let nextUp: Tier | undefined

/** Asks Haiku how hard the job is. Falls back to a guess if it can't say. */
async function judge($: EngineInterface, request: string, lastAnswer = ''): Promise<Need> {
  const askedAt = await $.clock.now()
  if (isAway(office, 'haiku', askedAt) || judgeRestsUntil > askedAt) return guess(request)
  try {
    const reply = await $.model.complete({
      model: 'haiku',
      system: JUDGE,
      prompt: brief(request, lastAnswer, lessons.slice(-LESSONS_SHOWN)),
      schema: VERDICT,
      maxTokens: 80,
      thinking: false,
      effort: 'low',
      timeoutMs: JUDGE_TIMEOUT_MS,
    })
    if (!reply.isAnswered) {
      const now = await $.clock.now()
      if (reply.reason === 'api-error' && (reply.status === 403 || reply.status === 404)) sendAway(office, 'haiku', now)
      if (now - askedAt >= JUDGE_TIMEOUT_MS) judgeRestsUntil = now + JUDGE_REST_MS
      return guess(request)
    }
    if (reply.model && tierOf(reply.model)) office.models.haiku = reply.model
    const salary = costOf({ ...reply.usage, model: office.models.haiku ?? 'haiku' })
    for (const payroll of [session, unsaved]) {
      payroll.decisions += 1
      payroll.salary += salary
    }
    return verdict(reply.text) ?? guess(request)
  } catch {
    return guess(request)
  }
}

/** The end of the last answer, which says what "yes" says yes to. */
async function lastAnswer($: EngineInterface): Promise<string> {
  const rows = await $.session.messages({ last: 12 })
  if ('deny' in rows) return ''
  return rows.findLast(row => row.role === 'assistant' && row.text.trim() !== '')?.text ?? ''
}

/** What the skill behind a slash command tells the model to do. */
async function skillText($: EngineInterface): Promise<string> {
  const rows = await $.session.messages({ last: 1, as: 'api' })
  if ('deny' in rows) return ''
  return (rows.at(-1)?.content ?? [])
    .flatMap(block => (block.type === 'text' ? [String(block.text)] : []))
    .filter(text => !/^\s*<(system-reminder|command-)/.test(text))
    .join('\n')
}

/** The plan somebody just approved, whether or not they changed it first. */
const planIn = ({ result, text = '' }: { result: unknown; text?: string }) => {
  const { plan } = (result ?? {}) as { plan?: unknown }
  return typeof plan === 'string' ? plan : text
}

/** Leaves a line in the debug log (`claude --debug`), for whoever wonders why. */
const note = ($: EngineInterface, what: string, { need, tier, why }: Job) =>
  $.ui.log(`${what}: ${need.work ? `"${need.work}", ` : ''}judged ${need.grade}${need.size}, given to ${nameOf(tier)}, ${why}`, { to: 'debug' })

/** Sizes up what is on the main desk's pile and decides who gets it. */
async function takeIn($: EngineInterface, desk: Desk, usesJudge: boolean): Promise<void> {
  const inbox = desk.inbox!
  desk.inbox = undefined
  desk.job = undefined
  const { context } = await $.session.usage()
  catchUp(desk, context.tokens, await $.clock.now())
  if ('need' in inbox) {
    give(office, desk, inbox.need, await $.clock.now())
    return note($, inbox.what, desk.job!)
  }

  const isPlan = 'plan' in inbox
  const request = isPlan ? carryOut(inbox.plan) : inbox.request
  const asked = askedFor(request) ?? nextUp
  let need = asked ? guess(request) : obvious(request)
  // After /demote the job is as easy as the person said, whatever its words suggest.
  if (need && nextUp) need = { ...need, grade: (rank(nextUp) + 1) as Grade }
  if (!need && !usesJudge) need = guess(request)
  if (!need && request.startsWith('/')) need = await judge($, `${request}\n\n${await skillText($)}`)
  need ??= await judge($, request, isPlan ? '' : await lastAnswer($))
  nextUp = undefined
  placed = request

  // A plan is what the rest of the work hangs on.
  const { value: mode } = await $.state.get({ plugin: 'engine', key: 'mode' })
  if (mode === 'plan' || isDelegation(request)) need = { ...need, grade: Math.max(3, need.grade) as Grade }
  give(office, desk, need, await $.clock.now(), asked)
  note($, isPlan ? 'the plan' : 'the prompt', desk.job!)
}

/** Whether a limit that all the Claudes share is used up. Then nobody else would get an answer either. */
async function isSpent($: EngineInterface): Promise<boolean> {
  const { rateLimits } = await $.session.usage()
  return rateLimits.some(({ percentUsed }) => percentUsed >= 100)
}

const book = (bill: Bill) => {
  pay(session, bill)
  pay(unsaved, bill)
}

/** Adds what this session did since the last save to the all-time payroll, which other sessions write too. */
async function save($: EngineInterface): Promise<void> {
  const mine = unsaved
  unsaved = newPayroll(mine.since)
  for (let attempt = 0; attempt < 5; attempt++) {
    const kept = await $.store.get('payroll', { isVersioned: true })
    const total = isPayroll(kept.value) ? merge(kept.value, mine) : mine
    const { isSet } = await $.store.set('payroll', total, { ifVersion: kept.version })
    if (isSet) return
  }
  unsaved = merge(unsaved, mine)
}

/** Remembers a correction, and applies it to the next prompt. */
async function review($: EngineInterface, tier: Tier): Promise<string> {
  const lesson = { text: placed.slice(0, 400), grade: (rank(tier) + 1) as Grade }
  lessons = [...lessons.filter(({ text }) => text !== lesson.text), lesson].slice(-LESSONS_KEPT)
  nextUp = tier
  await $.store.set('lessons', lessons)
  return `Noted. Jobs like that go to ${nameOf(tier)} from now on, and so does your next prompt.`
}

/** What /promote answers. */
async function promote($: EngineInterface): Promise<string> {
  const desk = office.desks.get(MAIN)
  if (!desk?.job || !placed) return 'Nobody to promote yet.'
  const senior = promoted(desk.job.tier)
  if (rank(desk.job.tier) >= rank(desk.home)) {
    const more = desk.home === 'fable' ? '' : ` /model ${senior} raises the ceiling.`
    return `${nameOf(desk.job.tier)} already had that one, and nobody here is more senior.${more}`
  }
  return review($, senior)
}

/** What /demote answers. */
async function demote($: EngineInterface): Promise<string> {
  const desk = office.desks.get(MAIN)
  if (!desk?.job || !placed) return 'Nobody to demote yet.'
  if (desk.job.tier === 'haiku') return 'Haiku had that one. There is nobody more junior.'
  return review($, tierFor(rank(desk.job.tier) as Grade))
}

/** What /payroll answers. */
async function receipt($: EngineInterface): Promise<string> {
  const kept = await $.store.get('payroll')
  const total = isPayroll(kept) ? merge(kept, unsaved) : unsaved
  const slips = [slip('This session', session)]
  if (total.since < session.since) slips.push(slip(`Since ${new Date(total.since).toISOString().slice(0, 10)}`, total))
  if ([session, total].some(isCatchingUp)) slips.push('Each Claude that joins has to read the whole conversation first. It usually takes a few prompts to earn that back.')
  slips.push("Estimates at API list prices, from each request's token counts. On a subscription they show how much lighter you are on your limits.")
  return slips.join('\n\n')
}

/** Whether a command by this name is somebody else's: one the person made, or another plugin's. Then it stays theirs. */
const isTaken = async ($: EngineInterface, name: string) =>
  (await $.command.list()).some(each => each.name === name && each.plugin !== PLUGIN)

export const register: Register = (on, options) => {
  const usesJudge = options.judge !== false
  const showsBand = options.band !== false

  on('session.start', async ($, e, next) => {
    const now = await $.clock.now()
    office = openOffice()
    session = newPayroll(now)
    unsaved = newPayroll(now)
    isOn = (await $.store.get('isOn')) !== false
    const kept = await $.store.get('lessons')
    lessons = Array.isArray(kept) ? (kept as Lesson[]) : []

    if (!(await isTaken($, 'manager')))
      await $.command.register({ name: 'manager', description: 'Who is working on what, and why', argumentHint: '[on|off|payroll|promote|demote]' })
    if (!(await isTaken($, 'payroll'))) await $.command.register({ name: 'payroll', description: 'What each Claude cost, and what that saved you' })
    if (!(await isTaken($, 'promote'))) await $.command.register({ name: 'promote', description: 'That job needed someone more senior' })
    if (!(await isTaken($, 'demote'))) await $.command.register({ name: 'demote', description: 'That job was too easy for who got it' })
    return next(e)
  })

  // Another conversation takes this one's place: /clear, /resume.
  on('session.end', ($, e, next) => {
    office.desks.clear()
    placed = ''
    nextUp = undefined
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined || !isOn) return next(e)
    let desk = office.desks.get(MAIN)
    if (!desk) {
      desk = newDesk(MAIN, await $.session.model(), 'this conversation')
      office.desks.set(MAIN, desk)
    }
    const reporter = reportFrom(e.text)
    const partOf = reporter ? office.desks.get(reporter)?.partOf : undefined
    if (partOf) {
      desk.inbox = { need: partOf, what: 'a report' }
    } else if (desk.isCutOff && desk.job && !nextUp && saysGoOn(e.text)) {
      // If the judge was cut off as well, the job still has to be sized up.
      desk.inbox = desk.job.need.work ? { need: desk.job.need, what: 'the same job' } : { request: placed }
    } else if (e.text.trim() !== '' && !/^\s*<(task-notification|system-reminder)/.test(e.text)) {
      desk.inbox = { request: typed(e.text) }
    }
    // Whatever else starts a turn on its own carries on with whoever is there.
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const isOurs = isOn && !e.fork && !e.resume && !e.isTeammate && e.model === undefined && (e.workflow || STAFFED.has(e.subagentType))
    if (!isOurs) return next(e)
    const boss = office.desks.get(e.parentAgentId ?? MAIN)
    const task = `${e.description}\n${e.prompt}`
    const need = usesJudge ? await judge($, task) : guess(task)
    // Claude Code never runs Explore above Opus, so that is what it would have cost.
    const unmanaged = boss?.homeModel ?? e.parentModel
    const desk = newDesk('', e.subagentType === 'Explore' && tierOf(unmanaged) === 'fable' ? 'opus' : unmanaged, e.description)
    desk.partOf = boss?.job?.need
    give(office, desk, need, await $.clock.now())
    note($, `the subagent "${e.description}"`, desk.job!)

    const { tier } = desk.job!
    const started = await next(tier === tierOf(e.parentModel) ? e : { ...e, model: tier })
    if (started.agentId) {
      desk.id = started.agentId
      desk.isWorking = true
      office.desks.set(desk.id, desk)
      $.ui.invalidate('ui.render')
    }
    return started
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    const desk = office.desks.get(e.agentId ?? MAIN)
    if (!desk || !isOn) return yield* next(e)
    arrive(desk, e, e.agentId === undefined ? await $.session.model() : undefined)
    if (desk.inbox && !desk.handsOff) await takeIn($, desk, usesJudge)
    const staffed = async () => {
      const { model = e.model, effort = e.effort } = send(office, desk, e, await $.clock.now())
      $.ui.invalidate('ui.render')
      return { ...e, model, effort }
    }

    let result = yield* next(await staffed())
    const standIn = desk.out?.managed && desk.out.tier
    const isEmpty = !result.usage && !result.answer && result.toolUses.length === 0
    if (standIn && isEmpty && !next.signal.aborted && !(await isSpent($))) {
      // Claude Code has fallbacks for a model that is switched off, but not for a limit that is reached. Either way
      // the person's own model could have done this, so it does.
      result = yield* next(await staffed())
      if (!result.usage && !next.signal.aborted) callBack(office, standIn)
    }
    if (result.usage) book(file(office, desk, result.usage, await $.clock.now()))
    return result
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    const desk = office.desks.get(e.agentId ?? MAIN)
    if (!desk || !isOn || !result.messages) return result
    const now = await $.clock.now()
    if (result.usage) book(fileCompaction(desk, result.usage, now))
    // Ahead of time, the summary is only put by: the conversation stays as it is.
    if (e.trigger !== 'precompute') catchUp(desk, undefined, now)
    await save($)
    return result
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    const desk = office.desks.get(e.agentId ?? MAIN)
    if (!desk || result.deny !== undefined) return result
    if (result.isError) {
      if (!isTurnedDown(result.text ?? '')) desk.failures += 1
      return result
    }
    desk.failures = 0
    if (desk.id === MAIN && e.tool === 'EnterPlanMode') turnTo(desk, 'planning')
    if (desk.id === MAIN && e.tool === 'ExitPlanMode') turnTo(desk, { plan: planIn(result) })
    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const desk = office.desks.get(e.agentId ?? MAIN)
    if (desk) {
      desk.isWorking = false
      desk.isCutOff = e.reason !== 'answer'
      if (!desk.isCutOff) desk.turns += 1
      await save($)
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  on('command.run', { command: 'manager' }, async ($, e, next) => {
    if (await isTaken($, 'manager')) return next(e)
    const wish = e.args.trim().toLowerCase()
    if (wish === 'payroll') return { text: await receipt($) }
    if (wish === 'promote') return { text: await promote($) }
    if (wish === 'demote') return { text: await demote($) }
    if (wish === 'on' || wish === 'off') {
      isOn = wish === 'on'
      await $.store.set('isOn', isOn)
      $.ui.invalidate('ui.render')
      return { text: isOn ? 'The manager is back.' : 'The manager is on leave. Your own model does everything until /manager on.' }
    }
    if (!isOn) return { text: 'The manager is on leave. /manager on brings it back.' }
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'Middle Manager' })
    if (isPlaced) return { text: 'Org chart open.' }
    const desk = office.desks.get(MAIN)
    return { text: desk?.job ? `${nameOf(desk.job.tier)}, ${desk.job.effort} effort. ${reasonFor(desk)}` : 'Nobody is working yet.' }
  })

  on('command.run', { command: 'payroll' }, async ($, e, next) => ((await isTaken($, 'payroll')) ? next(e) : { text: await receipt($) }))
  on('command.run', { command: 'promote' }, async ($, e, next) => ((await isTaken($, 'promote')) ? next(e) : { text: await promote($) }))
  on('command.run', { command: 'demote' }, async ($, e, next) => ((await isTaken($, 'demote')) ? next(e) : { text: await demote($) }))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const desk = office.desks.get(MAIN)
    if (!showsBand || !isOn || e.props.hasSurvey || !desk?.job) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const gain = saved(session)
    return (
      <Box gap={2}>
        <Box gap={2} flexShrink={0}>
          <Text color={COLORS[desk.job.tier]} bold>
            {nameOf(desk.job.tier)}
          </Text>
          <Text dimColor>{desk.job.effort}</Text>
        </Box>
        <Text wrap="truncate-end">{reasonFor(desk)}</Text>
        {gain > 0.005 && (
          <Box flexShrink={0}>
            <Text dimColor>Saved {dollars(gain)}</Text>
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const main = office.desks.get(MAIN)
    // Whoever is at work comes first, then the last to finish. What doesn't fit under you and the main desk is left out.
    const others = [...office.desks.values()].filter(desk => desk !== main).reverse()
    const team = [...others.filter(desk => desk.isWorking).reverse(), ...others.filter(desk => !desk.isWorking)]
    const room = Math.max(0, e.props.scroll.bodyRows - 2)
    team.length = Math.min(team.length, room)
    const left = room - team.length
    const row = (desk: Desk, branch: string, label = desk.label) => (
      <Box gap={1}>
        <Box gap={1} flexShrink={0}>
          <Text dimColor>{branch}</Text>
          <Text color={desk.job && COLORS[desk.job.tier]} bold>
            {nameOf(desk.job?.tier ?? desk.home)}
          </Text>
          <Text dimColor>{desk.job?.effort ?? ''}</Text>
        </Box>
        <Text wrap="truncate-end" dimColor={!desk.isWorking}>
          {label}
        </Text>
      </Box>
    )
    return (
      <Box flexDirection="column">
        <Box gap={1}>
          <Text bold>You</Text>
          <Text dimColor>
            spent {dollars(spent(session))}. {alone(session)}
          </Text>
        </Box>
        {main ? row(main, '└─', main.job?.need.work) : <Text dimColor>└─ Nobody is working yet.</Text>}
        {team.map((desk, i) => row(desk, i === team.length - 1 ? '   └─' : '   ├─'))}
        {left > 1 && <Text> </Text>}
        {left > 0 && main?.job && <Text>{reasonFor(main)}</Text>}
      </Box>
    )
  })
}
