/**
 * Has real Claude Code write the exercises of Aider's polyglot benchmark twice, on Opus alone and with the plugin,
 * and runs each exercise's own tests on what comes back. As in that benchmark, Claude never sees the tests, and gets
 * a second try with their output when they fail.
 *
 *   node bench/exercises.ts python|javascript [alone|managed] [names]   on your own login, $3 to $5 at list price
 *   node bench/exercises.ts --references                                checks the grader: references pass, stubs fail
 *
 * The results go to bench/exercises.json, the replies to bench/cache/replies.
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

import { type Tier, tierOf } from '../plugin/engine/tiers.ts'

const COMMIT = '7e0611e77b54e2dea774cdc0aa00cf9f7ed6144f'
const CACHE = join(import.meta.dirname, 'cache/exercises')
const REPLIES = join(import.meta.dirname, 'cache/replies')
const RESULTS = join(import.meta.dirname, 'exercises.json')
const CLAUDE = process.env.CLAUDE_BIN ?? resolve(import.meta.dirname, '../node_modules/.bin/claude')
const PLUGIN = resolve(import.meta.dirname, '../plugin')
const AT_ONCE = 8
const run = promisify(execFile)

type Language = 'python' | 'javascript'
const LANGUAGES: Record<Language, { file: (name: string) => string; reference: string; test: (name: string) => string[]; runsOn: string }> = {
  python: {
    file: name => `${name.replaceAll('-', '_')}.py`,
    reference: '.meta/example.py',
    test: name => ['python3', '-B', '-m', 'unittest', `${name.replaceAll('-', '_')}_test`],
    runsOn: 'Python 3.9 with the standard library',
  },
  javascript: {
    file: name => `${name}.js`,
    reference: '.meta/proof.ci.js',
    test: name => ['node', '--import', join(import.meta.dirname, 'jest.ts'), `${name}.spec.js`],
    runsOn: 'Node 24 as an ES module, without packages',
  },
}

type Exercise = { language: Language; name: string; file: string; folder: string; stub: string; instructions: string; reference: string }
type Arm = 'alone' | 'managed'
export type Attempt = {
  exercise: string
  arm: Arm
  /** The try that passed the tests, or null when neither did. */
  passedOn: 1 | 2 | null
  /** Who wrote each try. */
  by: (Tier | undefined)[]
  dollars: number
  seconds: number
  /** Tokens written on the first try, thinking included. */
  output: number
}

async function download() {
  if (existsSync(join(CACHE, `polyglot-benchmark-${COMMIT}/javascript`))) return
  await mkdir(CACHE, { recursive: true })
  const response = await fetch(`https://codeload.github.com/Aider-AI/polyglot-benchmark/tar.gz/${COMMIT}`)
  const archive = join(CACHE, 'polyglot.tar.gz')
  await writeFile(archive, Buffer.from(await response.arrayBuffer()))
  await run('tar', ['-xzf', archive, '-C', CACHE, ...['python', 'javascript'].map(each => `polyglot-benchmark-${COMMIT}/${each}`)])
}

/** Asks for a refactoring, so its tests pass before anyone has done anything. */
const LEFT_OUT = 'ledger'

async function load(language: Language): Promise<Exercise[]> {
  const practice = join(CACHE, `polyglot-benchmark-${COMMIT}`, language, 'exercises/practice')
  return Promise.all(
    (await readdir(practice)).filter(name => name !== LEFT_OUT).sort().map(async name => {
      const folder = join(practice, name)
      const file = LANGUAGES[language].file(name)
      const read = (path: string) => readFile(join(folder, path), 'utf8').catch(() => '')
      const docs = await Promise.all(['.docs/introduction.md', '.docs/instructions.md', '.docs/instructions.append.md'].map(read))
      const instructions = docs.filter(Boolean).join('\n\n').trim()
      return { language, name, file, folder, instructions, stub: await read(file), reference: await read(LANGUAGES[language].reference) }
    }),
  )
}

const promptFor = ({ language, file, stub, instructions }: Exercise) => `${instructions}

This is ${file} so far:

\`\`\`${language}
${stub.trim()}
\`\`\`

Reply with the finished ${file}, whole, in one code block. Keep the names as they are. It has to run on ${LANGUAGES[language].runsOn}.`

const secondPromptFor = ({ file }: Exercise, output: string) => `The tests fail:

\`\`\`
${output.trim().slice(-4000)}
\`\`\`

The tests are right. Fix ${file} and reply with all of it again, in one code block.`

const newFolder = async () => realpath(await mkdtemp(join(tmpdir(), 'middle-manager-exercise-')))

/**
 * Runs an exercise's tests on a solution and returns what they printed if they failed. The code can't reach the
 * network or write outside its own folder.
 */
async function failure({ language, name, file, folder: source }: Exercise, solution: string): Promise<string | undefined> {
  const folder = await newFolder()
  // Everything but the hidden folders, which hold the reference.
  await cp(source, folder, { recursive: true, filter: path => !basename(path).startsWith('.') })
  await writeFile(join(folder, file), solution)
  const test = LANGUAGES[language].test(name)
  const [command, ...args] =
    process.platform === 'darwin'
      ? ['sandbox-exec', '-p', `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "${folder}") (subpath "/dev"))`, ...test]
      : ['bwrap', '--ro-bind', '/', '/', '--dev', '/dev', '--bind', folder, folder, '--unshare-net', ...test]
  try {
    await run(command!, args, { cwd: folder, timeout: 30_000, env: { PATH: process.env.PATH, HOME: folder, TZ: 'UTC', NO_COLOR: '1' } })
    return undefined
  } catch (error) {
    const { code, killed, stdout, stderr } = error as { code?: string; killed?: boolean; stdout: string; stderr: string }
    if (code === 'ENOENT') throw error
    return `${stdout}\n${stderr}${killed ? '\nStopped after 30 seconds.' : ''}`
  }
}

/** The longest code block of a reply. */
const codeIn = (reply: string) => [...reply.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map(match => match[1]!).sort((a, b) => b.length - a.length)[0] ?? reply

async function attempt(exercise: Exercise, arm: Arm): Promise<Attempt> {
  const args = ['-p', '--model', 'opus', '--tools', '', '--max-budget-usd', '1']
  args.push('--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose')
  // Nothing of yours takes part: no settings, plugins or servers. Nothing is saved to your history either.
  args.push('--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence')
  if (arm === 'managed') args.push('--plugin-dir', PLUGIN)
  const child = spawn(CLAUDE, args, { cwd: await newFolder(), stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()

  const by: (Tier | undefined)[] = []
  let [dollars, seconds] = [0, 0]
  const ask = async (prompt: string): Promise<{ result: string; usage: { output_tokens: number } }> => {
    const start = Date.now()
    child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null })}\n`)
    let model = ''
    for (let line = await lines.next(); !line.done; line = await lines.next()) {
      const event = JSON.parse(line.value)
      if (event.type === 'assistant') model = event.message.model
      if (event.type !== 'result') continue
      if (event.is_error) throw new Error(`${exercise.name}, ${arm}: ${event.result ?? event.subtype}`)
      by.push(tierOf(model))
      dollars = event.total_cost_usd
      seconds += (Date.now() - start) / 1000
      await writeFile(join(REPLIES, `${exercise.language}-${exercise.name}-${arm}-${by.length}.md`), event.result)
      return event
    }
    throw new Error(`${exercise.name}, ${arm}: no answer`)
  }

  const first = await ask(promptFor(exercise))
  const complaint = await failure(exercise, codeIn(first.result))
  let passedOn: Attempt['passedOn'] = complaint === undefined ? 1 : null
  if (complaint !== undefined) {
    const second = await ask(secondPromptFor(exercise, complaint))
    if ((await failure(exercise, codeIn(second.result))) === undefined) passedOn = 2
  }
  child.stdin.end()
  return { exercise: exercise.name, arm, passedOn, by, dollars: Number(dollars.toFixed(4)), seconds: Number(seconds.toFixed(1)), output: first.usage.output_tokens }
}

async function inLanes<T>(jobs: (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = []
  const queue = [...jobs]
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) results.push(await job())
    }),
  )
  return results
}

export function summary(attempts: Attempt[]): string {
  const lines = (['alone', 'managed'] as const).map(arm => {
    const mine = attempts.filter(each => each.arm === arm)
    const sum = (of: (each: Attempt) => number) => mine.reduce((total, each) => total + of(each), 0)
    const by = Object.entries(Object.groupBy(mine, each => each.by.join(' then '))).map(([who, list]) => `${who} ${list!.length}`)
    return `${arm.padEnd(8)} ${sum(each => Number(each.passedOn === 1))} of ${mine.length} on the first try, ${sum(each => Number(each.passedOn !== null))} by the second, $${sum(each => each.dollars).toFixed(2)}, ${(sum(each => each.seconds) / mine.length).toFixed(1)} s and ${Math.round(sum(each => each.output) / mine.length)} tokens each (${by.join(', ')})`
  })
  const missed = attempts.filter(each => each.passedOn !== 1).map(each => `  ${each.exercise}, ${each.arm}: ${each.by.join(' then ')}, ${each.passedOn ? 'passed on the second try' : 'never passed'}`)
  return [...lines, ...missed].join('\n')
}

if (import.meta.main) {
  await download()
  await mkdir(REPLIES, { recursive: true })
  const [language, ...words] = process.argv.slice(2)
  if (language === '--references') {
    for (const each of ['python', 'javascript'] as const) {
      const exercises = await load(each)
      const wrong = await inLanes(
        exercises.map(exercise => async () => {
          const [reference, stub] = [await failure(exercise, exercise.reference), await failure(exercise, exercise.stub)]
          return reference === undefined && stub !== undefined ? [] : [`${exercise.name}: ${reference ?? 'the stub passes'}`]
        }),
      )
      console.log(wrong.flat().join('\n') || `${each}: all ${exercises.length} references pass and all stubs fail.`)
    }
  } else if (language === 'python' || language === 'javascript') {
    const isArm = (word: string): word is Arm => word === 'alone' || word === 'managed'
    const arms = words.some(isArm) ? words.filter(isArm) : (['alone', 'managed'] as const)
    const names = words.filter(word => !isArm(word))
    const chosen = (await load(language)).filter(({ name }) => names.length === 0 || names.includes(name))
    const attempts = await inLanes(chosen.flatMap(exercise => arms.map(arm => () => attempt(exercise, arm))))
    const all: Record<string, Attempt[]> = existsSync(RESULTS) ? JSON.parse(await readFile(RESULTS, 'utf8')) : {}
    if (names.length === 0) attempts.push(...(all[language] ?? []).filter(({ arm }) => !arms.includes(arm)))
    attempts.sort((a, b) => a.exercise.localeCompare(b.exercise) || a.arm.localeCompare(b.arm))
    console.log(summary(attempts))
    if (names.length === 0) {
      all[language] = attempts
      const parts = Object.entries(all).map(([each, list]) => `  "${each}": [\n${list.map(one => `    ${JSON.stringify(one)}`).join(',\n')}\n  ]`)
      await writeFile(RESULTS, `{\n${parts.join(',\n')}\n}\n`)
    }
  } else {
    console.log('node bench/exercises.ts python|javascript [alone|managed] [names], or --references')
  }
}
