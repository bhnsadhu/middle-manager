/**
 * Holds the same conversations with real Claude Code twice, on Opus alone and with the plugin, and checks the
 * receipt: what /payroll says Opus alone would have cost, against what Opus alone did cost.
 *
 *   node bench/live.ts [alone|managed] [names]   on your own login, about $3 at list price for everything
 *   node bench/live.ts --summary                 the last results again
 *
 * They are about bench/jobs, a small package with a few bugs in it. Claude only has tools that read, and every
 * session starts on a fresh copy. The results go to bench/live.json, everything that was said to bench/cache/live.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

import { TIERS, type Tier, rank, tierOf } from '../plugin/engine/tiers.ts'

const RESULTS = join(import.meta.dirname, 'live.json')
const TRANSCRIPTS = join(import.meta.dirname, 'cache/live')
const CLAUDE = process.env.CLAUDE_BIN ?? resolve(import.meta.dirname, '../node_modules/.bin/claude')
const PLUGIN = resolve(import.meta.dirname, '../plugin')
const AT_ONCE = 8

const CONVERSATIONS: Record<string, string[]> = {
  changelog: [
    'what does src/slug.js do with accents?',
    'write jsdoc for src/store.js, just show me',
    'two workers sometimes run the same job. why?',
    'write a test that catches it, just show me',
    'one line for the changelog about that fix',
  ],
  size: [
    'what does src/slug.js do with accents?',
    'add queue.size() for waiting jobs, with a test. just show me the code',
    'two workers sometimes run the same job. why?',
    'one line for the changelog about that',
  ],
  clear: [
    'what does src/slug.js do with accents?',
    'add queue.size() for waiting jobs, with a test. just show me the code',
    'now queue.clear() the same way',
    'write jsdoc for src/retry.js, just show me',
    'two workers sometimes run the same job. why?',
    'write a test that catches it, just show me',
    'one line for the changelog about that',
  ],
  retries: [
    'where is the retry delay set?',
    "make the max delay configurable per queue. show me the change, don't edit",
    'and a test for it',
    'maxAttempts: 1 runs three times. why?',
    'show me the fix',
    'update the jsdoc there to match',
    'commit message?',
  ],
  schedule: [
    'what formats does `every` take?',
    "add support for weekly jobs, like { weekly: 'mon 09:00' }. show me the code",
    'tests for that, just show me',
    'a daily job ran twice the night the clocks went back. how?',
    "what's the smallest fix?",
    'write the README section on recurring jobs',
    'shorter',
  ],
  crash: [
    'what happens to a running job when its worker crashes?',
    'design a way to recover those. compare two options and pick one',
    'show me the code for the one you picked',
    'how would I test a crash without killing the process?',
    'what does idleMs do again?',
    'rename it to pollMs everywhere, show me the diff',
    'changelog entry for all of this',
  ],
  cli: [
    'what does this package export?',
    'I want a small CLI: jobs list <folder>. show me bin/jobs.js',
    'add --status to filter',
    'and print a table instead of json',
    'package.json changes for that?',
    'usage text for the README',
    'does listing ever show half-written files?',
  ],
  types: [
    'is there a type for a job anywhere?',
    'write index.d.ts for the whole package, just show me',
    'why is `every` optional there?',
    'make data generic',
    'all() throws on a new folder. fix?',
    'what other inputs break this package? list the worst three',
    'write issues for those, title and one line each',
  ],
}

type Arm = 'alone' | 'managed'
/** Tokens in the whole prompt, how many of them came from the cache, tokens written. */
type Request = [prompt: number, read: number, output: number]
type Answer = { by: Tier | undefined; dollars: number; seconds: number; output: number; requests: Request[] }
type Talk = {
  answers: Answer[]
  dollars: number
  /** What the receipt says Opus alone would have cost. */
  claimed?: number
}
type Results = Record<string, Partial<Record<Arm, Talk>>>

async function talk(name: string, arm: Arm): Promise<Talk> {
  const folder = join(await realpath(await mkdtemp(join(tmpdir(), 'middle-manager-live-'))), 'jobs')
  await cp(join(import.meta.dirname, 'jobs'), folder, { recursive: true })
  const args = ['-p', '--model', 'opus', '--permission-mode', 'default', '--tools', 'Read,Glob,Grep', '--max-budget-usd', '2']
  args.push('--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages', '--verbose')
  // Nothing of yours takes part: no settings, plugins or servers. Nothing is saved to your history either.
  args.push('--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence')
  if (arm === 'managed') {
    // Claude Code adds to a log that is there already.
    const log = join(TRANSCRIPTS, `${name}.log`)
    await writeFile(log, '')
    args.push('--plugin-dir', PLUGIN, '--debug-file', log)
  }
  const child = spawn(CLAUDE, args, { cwd: folder, stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()

  const began = Date.now()
  const transcript: object[] = []
  let dollars = 0
  const ask = async (prompt: string): Promise<Answer & { text: string }> => {
    const start = Date.now()
    transcript.push({ at: start - began, type: 'asked', text: prompt })
    child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null })}\n`)
    let model = ''
    const requests: Request[] = []
    for (let line = await lines.next(); !line.done; line = await lines.next()) {
      const event = JSON.parse(line.value)
      transcript.push({ at: Date.now() - began, ...event })
      if (event.type === 'assistant') model = event.message.model
      if (event.event?.type === 'message_delta') {
        const { input_tokens: fresh, cache_creation_input_tokens: kept, cache_read_input_tokens: read, output_tokens: output } = event.event.usage
        requests.push([fresh + kept + read, read, output])
      }
      if (event.type !== 'result') continue
      if (event.is_error) throw new Error(`"${prompt}", ${arm}: ${event.result ?? event.subtype}`)
      const spent = event.total_cost_usd - dollars
      dollars = event.total_cost_usd
      return { by: tierOf(model), dollars: Number(spent.toFixed(5)), seconds: (Date.now() - start) / 1000, output: event.usage.output_tokens, requests, text: event.result }
    }
    throw new Error(`"${prompt}", ${arm}: no answer`)
  }

  const answers: Answer[] = []
  for (const prompt of CONVERSATIONS[name]!) {
    const { text: _, ...answer } = await ask(prompt)
    answers.push(answer)
  }
  const result: Talk = { answers, dollars: Number(dollars.toFixed(5)) }
  if (arm === 'managed') {
    const slip = (await ask('/payroll')).text
    result.claimed = Number(/alone: \$(\d+\.\d\d)/.exec(slip)?.[1])
  }
  child.stdin.end()
  await writeFile(join(TRANSCRIPTS, `${name}-${arm}.json`), JSON.stringify(transcript))
  return result
}

export const load = async (): Promise<Results> => (existsSync(RESULTS) ? JSON.parse(await readFile(RESULTS, 'utf8')) : {})

/** Each answer a cheaper Claude gave, next to the one Opus alone gave to the same prompt. */
export const standIns = (results: Results) =>
  Object.values(results).flatMap(({ alone, managed }) =>
    alone && managed ? managed.answers.map((answer, i) => ({ managed: answer, alone: alone.answers[i]! })).filter(({ managed: { by } }) => by && rank(by) < rank('opus')) : [],
  )

const add = (numbers: number[]) => numbers.reduce((sum, each) => sum + each, 0)
const money = (amount: number) => `$${amount.toFixed(2)}`

export function summary(results: Results): string {
  const both = Object.entries(results).flatMap(([name, { alone, managed }]) => (alone && managed ? [{ name, alone, managed }] : []))
  const rows = both.map(({ name, alone, managed }) => [name, money(alone.dollars), money(managed.claimed!), money(managed.dollars), managed.answers.map(({ by }) => by?.[0]?.toUpperCase()).join('')])
  rows.unshift(['', 'Opus alone', 'receipt', 'managed', 'by'])
  rows.push(['together', money(add(both.map(({ alone }) => alone.dollars))), money(add(both.map(({ managed }) => managed.claimed!))), money(add(both.map(({ managed }) => managed.dollars)))])
  const table = rows.map(row => row.map((cell, i) => cell.padEnd([12, 12, 9, 9, 0][i]!)).join('').trimEnd())

  const pairs = both.flatMap(({ alone, managed }) => managed.answers.map((answer, i) => ({ managed: answer, alone: alone.answers[i]! })))
  const writes = TIERS.flatMap(tier => {
    const mine = pairs.filter(pair => pair.managed.by === tier)
    if (mine.length === 0) return []
    const [here, there] = [add(mine.map(pair => pair.managed.output)), add(mine.map(pair => pair.alone.output))]
    return [`${tier}: ${mine.length} answers, ${here} tokens where Opus alone wrote ${there}, ${(here / there).toFixed(2)} times as much`]
  })
  const seconds = (arm: Arm) => (add(pairs.map(pair => pair[arm].seconds)) / pairs.length).toFixed(1)
  return [...table, '', ...writes, '', `${seconds('alone')} s an answer alone, ${seconds('managed')} s managed`].join('\n')
}

if (import.meta.main) {
  const results = await load()
  const words = process.argv.slice(2)
  if (!words.includes('--summary')) {
    const arms = (['alone', 'managed'] as const).filter(arm => words.includes(arm) || !words.some(word => word === 'alone' || word === 'managed'))
    await mkdir(TRANSCRIPTS, { recursive: true })
    const names = Object.keys(CONVERSATIONS).filter(name => words.includes(name) || !words.some(word => word in CONVERSATIONS))
    const queue = names.flatMap(name => arms.map(arm => ({ name, arm })))
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) (results[next.name] ??= {})[next.arm] = await talk(next.name, next.arm)
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    const parts = Object.keys(CONVERSATIONS).filter(name => results[name]).map(name => {
      const arms = Object.entries(results[name]!).map(([arm, { answers, ...rest }]) => {
        const list = answers.map(answer => `      ${JSON.stringify(answer)}`).join(',\n')
        return `    "${arm}": { ${JSON.stringify(rest).slice(1, -1)}, "answers": [\n${list}\n    ] }`
      })
      return `  "${name}": {\n${arms.join(',\n')}\n  }`
    })
    await writeFile(RESULTS, `{\n${parts.join(',\n')}\n}\n`)
  }
  console.log(summary(results))
}
