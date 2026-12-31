import assert from 'node:assert/strict'
import { test } from 'node:test'

import { askedFor, brief, carryOut, guess, isDelegation, obvious, reportFrom, saysGoOn, typed, verdict } from '../../plugin/engine/need.ts'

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

test('“continue” is told from a new job that starts with the word', () => {
  const same = [
    ...['continue', 'Continue.', 'ok, continue please', 'go on', 'keep going', 'try again', 'retry', 'continue where you left off'],
    'Your claude.ai usage limit has reset. Continue the task you were working on when the limit was reached; do not repeat work that is already complete.',
    'I hit my usage limit while you were working, but it has reset now. Please continue from where you left off.',
  ]
  const fresh = ['continue with the login page', 'go on and add tests', 'again, why is this slow?', 'continue where you left off, but rewrite the parser first', 'resume parsing after an error']
  assert.deepEqual(same.filter(text => !saysGoOn(text)), [])
  assert.deepEqual(fresh.filter(saysGoOn), [])
})

test('only the verdict in the judge’s answer counts', () => {
  assert.deepEqual(verdict('{"work":"carry out a written plan","verdict":"2L"}'), { grade: 2, size: 'L', work: 'carry out a written plan' })
  assert.deepEqual(verdict('{"work":"find why it waits 2 s, then 4 s","verdict":"3M"}'), { grade: 3, size: 'M', work: 'find why it waits 2 s, then 4 s' })
  assert.deepEqual(verdict('{"work":"rename many files","verdict":"1M"}'), { grade: 2, size: 'M', work: 'rename many files' }, 'ten steps is no errand')
  assert.equal(verdict('{"work":" look\\n up \\u001b[31ma setting ","verdict":"1S"}')?.work, 'look up [31ma setting', 'no control characters')
  for (const reply of ['', '2M', 'null', '{"work":"wait 2 s"', '{"work":"x","verdict":"7M"}']) assert.equal(verdict(reply), undefined, reply)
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
    // Whoever wrote the plan has done the hard part.
    [carryOut('# Fix the race condition\n\n1. Rework the architecture of the queue'), 2],
    ['Implement the following plan:\n\n# Find the memory leak', 2],
  ]
  for (const [line, grade] of cases) assert.equal(guess(line).grade, grade, line)
})
