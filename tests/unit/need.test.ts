import assert from 'node:assert/strict'
import { test } from 'node:test'

import { askedFor, brief, guess, isDelegation, obvious, reportFrom, typed, verdict } from '../../plugin/engine/need.ts'

test('only prompts that can’t mean anything else skip the judge', () => {
  for (const line of ['commit and push', 'ok commit this', 'push to main', 'thanks!', 'git push', 'lgtm']) assert.deepEqual(obvious(line), { grade: 1, size: 'S' }, line)
  for (const line of ['yes', 'go ahead', 'continue', 'commit the refactor of the parser and fix what breaks', 'push the button into the corner']) assert.equal(obvious(line), undefined, line)
})

test('a Claude can be asked for by name', () => {
  assert.equal(askedFor('opus: fix the race'), 'opus')
  assert.equal(askedFor('Fable: design it'), 'fable')
  for (const line of ['opus', 'use opus: it is better', 'sonnet:', 'why is haiku: slow']) assert.equal(askedFor(line), undefined, line)
})

test('a slash command is read as it was typed', () => {
  assert.equal(typed('<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>12 now</command-args>'), '/review 12 now')
  assert.equal(typed('<command-message>init</command-message>\n<command-name>/init</command-name>'), '/init')
  assert.equal(typed('fix <div> in header'), 'fix <div> in header')
  assert.ok(isDelegation('/delegate write the docs') && isDelegation('/middle-manager:delegate x'))
  assert.ok(!isDelegation('/delegates') && !isDelegation('delegate this'))
})

test('a subagent’s report says whose it is', () => {
  assert.equal(reportFrom('<task-notification>\n<task-id>a5859f</task-id>\n<status>completed</status>'), 'a5859f')
  assert.equal(reportFrom('what does <task-notification><task-id>x</task-id> mean?'), undefined)
})

test('the judge’s answer is read whatever it is wrapped in', () => {
  assert.deepEqual(verdict('2M'), { grade: 2, size: 'M' })
  assert.deepEqual(verdict('Answer: 3 l.'), { grade: 3, size: 'L' })
  assert.deepEqual(verdict('1M'), { grade: 2, size: 'M' }, 'ten steps is no errand')
  for (const reply of ['', 'five', '7M', 'I would say medium']) assert.equal(verdict(reply), undefined, reply)
})

test('the judge gets the ends of a long request and no more', () => {
  const text = brief(`START ${'x'.repeat(50_000)} END`, `old ${'y'.repeat(5_000)} the last words`, [{ text: 'fix\nit', grade: 3 }])
  assert.ok(text.length < 4_200)
  for (const part of ['START', 'END', 'the last words', '3: fix it']) assert.ok(text.includes(part), part)
  assert.ok(!text.includes('old y'))
})

test('the guess is right about plain cases', () => {
  const cases: [string, number][] = [
    ['what does this function do?', 1],
    ['fix the typo in the header', 1],
    ['implement a settings page with a dark mode toggle', 2],
    ['write tests for the parser', 2],
    ['there is a race condition when two workers start', 3],
    ['it still fails, no idea why', 3],
    ['build the whole app from scratch', 4],
  ]
  for (const [line, grade] of cases) assert.equal(guess(line).grade, grade, line)
})
