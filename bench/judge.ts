/**
 * Has the real judge size up the prompts in bench/cache/sessions.jsonl, through Claude Code and your own login.
 *
 *   node bench/judge.ts [how many sessions]
 *
 * About 2,000 prompts cost roughly 20 cents at list price. The answers go to bench/decisions.json, by session
 * and place in it, with no text from the sessions.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { JUDGE, VERDICT, brief, guess, obvious, verdict } from '../plugin/engine/need.ts'
import { hash, load } from './sessions.ts'

const PER_PROCESS = 400
const CLAUDE = process.env.CLAUDE_BIN ?? resolve(import.meta.dirname, '../node_modules/.bin/claude')

export type Decisions = {
  /** `2M` for each prompt a session's index holds, `-` where the manager doesn't ask the judge. */
  sessions: Record<string, string[]>
  judge: { asked: number; input: number; output: number; msMedian: number; msP90: number }
}

const folder = await mkdtemp(join(tmpdir(), 'middle-manager-judge-'))
const sessions = (await load()).sort((a, b) => hash(a.id) - hash(b.id)).slice(0, Number(process.argv[2] ?? 300))
const items = sessions.flatMap(({ id, prompts }) =>
  prompts.flatMap(({ text, skill, before }, i) =>
    text === undefined || obvious(text) ? [] : [{ key: `${id} ${i}`, prompt: skill ? brief(`${text}\n\n${skill}`, '') : brief(text, before) }],
  ),
)
console.log(`${sessions.length} sessions, ${items.length} prompts to judge`)

const batches = Array.from({ length: Math.ceil(items.length / PER_PROCESS) }, (_, i) => items.slice(i * PER_PROCESS, (i + 1) * PER_PROCESS))
const answers: Record<string, { text: string; input: number; output: number; ms: number }> = {}
await Promise.all(
  batches.map(async (batch, i) => {
    const [from, to] = [join(folder, `${i}.in.json`), join(folder, `${i}.out.json`)]
    await writeFile(from, JSON.stringify({ system: JUDGE, schema: VERDICT, items: batch }))
    const child = spawn(
      CLAUDE,
      ['-p', `/judge ${from} ${to}`, '--plugin-dir', join(import.meta.dirname, 'judge'), '--setting-sources', 'project', '--no-session-persistence'],
      { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => (said += chunk))
    await new Promise(done => child.on('close', done))
    console.log(said.trim())
    Object.assign(answers, JSON.parse(await readFile(to, 'utf8')))
  }),
)

const all = Object.values(answers)
const at = (share: number) => all.map(({ ms }) => ms).sort((a, b) => a - b)[Math.floor(share * all.length)] ?? 0
const decisions: Decisions = {
  sessions: Object.fromEntries(
    sessions.map(({ id, prompts }) => [
      id,
      prompts.map(({ text }, i) => {
        const answer = answers[`${id} ${i}`]
        if (!answer) return '-'
        const { grade, size } = verdict(answer.text) ?? guess(text!)
        return `${grade}${size}`
      }),
    ]),
  ),
  judge: {
    asked: all.length,
    input: all.reduce((sum, { input }) => sum + input, 0),
    output: all.reduce((sum, { output }) => sum + output, 0),
    msMedian: at(0.5),
    msP90: at(0.9),
  },
}
console.log(decisions.judge, 'unreadable:', all.filter(({ text }) => !verdict(text)).length)
await writeFile(join(import.meta.dirname, 'decisions.json'), `${JSON.stringify(decisions)}\n`)
