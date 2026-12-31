import type { Asked } from './decide.ts'

/** Typed into a small job queue's repository. The replies are Haiku's own. */
export const PROMPTS: readonly Asked[] = [
  { prompt: 'what does idleMs do again?', reply: '{"work":"explain what idleMs does","verdict":"1S"}', turnId: 'b' },
  { prompt: 'commit message?', reply: '{"work":"write a commit message for staged change","verdict":"1S"}', turnId: 'a' },
  {
    prompt: 'I want a small CLI: jobs list <folder>',
    reply: '{"work":"write a small CLI that lists jobs","verdict":"2S"}',
    turnId: 'a',
  },
  {
    prompt: 'all() throws on a new folder. fix?',
    reply: '{"work":"fix all() throwing on a new folder","verdict":"2S"}',
    turnId: 'c',
  },
  {
    prompt: 'two workers sometimes run the same job. why?',
    reply: '{"work":"find why two workers run the same job","verdict":"3M"}',
    turnId: 'a',
  },
  { prompt: 'fable: plan version 2', reply: '' },
]
/** The one that is picked when the page opens. */
export const FIRST = 4

export const EXAMPLE: Asked = {
  prompt: "add support for weekly jobs, like { weekly: 'mon 09:00' }. show me the code",
  reply: '{"work":"add weekly schedule support to job scheduler code","verdict":"2M"}',
  turnId: 'c',
}
