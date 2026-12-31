import { askedFor, guess, verdict } from '../../plugin/engine/need.ts'
import { type Desk, MAIN, arrive, catchUp, give, newDesk, openOffice, send } from '../../plugin/engine/office.ts'

/** A prompt, and what Haiku said when it was asked to size it up. */
export type Asked = { prompt: string; reply: string; turnId?: string }
/** The chat it is typed in: tokens so far, and prompts already answered. */
export type Chat = { tokens: number; turns: number }

const HOME = 'claude-opus-5-6'
export const FRESH: Chat = { tokens: 0, turns: 0 }

/** Who gets it. The plugin's own code, called in the order its hooks call it, with Opus as the person's /model. */
export function decide({ prompt, reply, turnId = 'a' }: Asked, chat = FRESH): Desk {
  const office = openOffice()
  office.models.haiku = 'claude-haiku-5-5'
  const desk = newDesk(MAIN, HOME, '')
  const step = { turnId, model: HOME, effort: 'medium' as const }
  desk.turns = chat.turns
  arrive(desk, step)
  catchUp(desk, chat.tokens, 1)
  const asked = askedFor(prompt)
  give(office, desk, (asked ? undefined : verdict(reply)) ?? guess(prompt), 1, asked)
  send(office, desk, step, 1)
  return desk
}
