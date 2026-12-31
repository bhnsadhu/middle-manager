import type { On } from 'claude-code'
import { type Engine, expect, mock, test } from 'claude-code/testing'

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const scroll = { offset: 0, bodyRows: 20 }

const BAND = {
  plugin: 'middle-manager',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 80, scroll, view: {} },
} as const

const PANE = {
  plugin: 'middle-manager',
  component: 'Pane',
  requestId: 'middle-manager',
  props: { title: 'Middle Manager', isFocused: false, bodyColumns: 60, placement: 'dock', scroll, view: {} },
} as const

/**
 * Stands for Claude Code beneath the plugin: Haiku judges every prompt 1S, and any model answers at once, unless the
 * subscription is used up. Returns who was asked.
 */
function engine(on: On, percentUsed = 0) {
  const asked: string[] = []
  const usage = { input_tokens: 0, output_tokens: 400, cache_read_input_tokens: 0, cache_creation_input_tokens: 20_000 }
  mock.clock(on)
  mock.store(on, {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.messages', () => ({ value: [] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000 }, rateLimits: [{ kind: 'five_hour', percentUsed }] } }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"work":"explain a function","verdict":"1S"}', usage } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    asked.push(e.model)
    if (percentUsed >= 100) return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null }
    yield { kind: 'text', index: 0, text: 'ok' }
    const model = e.model === 'haiku' ? 'claude-haiku-5-5' : e.model
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: { ...usage, model } }
  })
  return asked
}

/** Starts a session, sends one prompt, and says which model answered it. */
async function ask($: Engine) {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ turnId: 't', text: 'what does this do?' })
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-6', effort: 'medium', messageCount: 1 })
  let piece = await stream.next()
  while (!piece.done) piece = await stream.next()
  return piece.value.usage?.model
}

test('the band says who is on the job, on every surface', async ($, on) => {
  engine(on)
  expect(await ask($)).toBe('claude-haiku-5-5')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'Haiku' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Explain a function\. / })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Saved $0.06' })).toBeDefined()
    await ui.unmount()
  }
})

test('the org chart has you on top, on every surface', async ($, on) => {
  engine(on)
  await ask($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'You' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'explain a function' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^spent \$0\.01\. Opus alone: \$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Explain a function\. / })).toBeDefined()
    await ui.unmount()
  }
})

test('a low org chart leaves out the reason, not the money', async ($, on) => {
  engine(on)
  await ask($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, scroll: { offset: 0, bodyRows: 2 } } })
  expect(await ui.find({ type: 'Text', text: /^spent / })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Explain a function\. / })).toBeUndefined()
  await ui.unmount()
})

test('with the band off nothing is drawn', { options: { band: false } }, async ($, on) => {
  engine(on)
  await ask($)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
  await ui.unmount()
})

test('a limit that all the Claudes share is not blamed on one of them', async ($, on) => {
  const asked = engine(on, 100)
  await ask($)
  expect(asked).toEqual(['haiku'])
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Haiku' })).toBeDefined()
  await ui.unmount()
})
