import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const PLUGIN = resolve(import.meta.dirname, '../../plugin')
/** The program itself, by the name it has on every system: what npm puts in .bin can't be started without a shell on Windows. */
const CLAUDE = process.env.CLAUDE_BIN ?? resolve(import.meta.dirname, '../../node_modules/@anthropic-ai/claude-code/bin/claude.exe')
/** What Windows needs to start anything, and Claude Code to find Git Bash there. */
const WINDOWS = ['SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramData']
/** How long the output has to stay quiet before the next prompt goes in, so subagents' reports are done with. */
const QUIET_MS = 250

export type Options = {
  model?: string
  mode?: string
  /** Files to put in the home folder first, by path: a skill, an agent. */
  files?: Record<string, string>
  /** Doesn't wait for subagents in the background before the next prompt. */
  isImpatient?: boolean
  /** Interrupts whatever is running, as Esc does, the moment this is true. */
  interruptWhen?: () => boolean
  /** Answers when Claude Code asks whether a tool may run. With nobody to ask, it has no plan mode either. */
  allows?: (tool: string) => boolean
  args?: string[]
}

export type Session = {
  /** What Claude Code answered to each prompt. */
  answers: string[]
  /** What Claude Code says the session cost. */
  cost: number
  log: string
}

/** A home folder and a project that several runs can share. */
export async function machine() {
  const home = await mkdtemp(join(tmpdir(), 'middle-manager-home-'))
  const work = await mkdtemp(join(tmpdir(), 'middle-manager-work-'))
  return {
    home,
    work,
    [Symbol.asyncDispose]: async () => {
      await Promise.all([home, work].map(folder => rm(folder, { recursive: true, force: true, maxRetries: 5 })))
    },
  }
}

/** Runs real Claude Code with the plugin loaded against `api`, and sends it each prompt in turn. */
export async function converse(api: string, prompts: string[], options: Options = {}, on?: { home: string; work: string }): Promise<Session> {
  await using own = on ? { ...on, [Symbol.asyncDispose]: async () => {} } : await machine()
  for (const [path, text] of Object.entries(options.files ?? {})) {
    await mkdir(dirname(join(own.home, path)), { recursive: true })
    await writeFile(join(own.home, path), text)
  }
  const debug = join(own.home, 'debug.log')
  const child = spawn(
    CLAUDE,
    [
      '-p',
      ...['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      ...['--model', options.model ?? 'opus'],
      ...['--permission-mode', options.mode ?? 'bypassPermissions'],
      ...['--plugin-dir', PLUGIN, '--debug-file', debug],
      ...(options.allows ? ['--permission-prompt-tool', 'stdio'] : []),
      ...(options.args ?? []),
    ],
    {
      cwd: own.work,
      env: {
        PATH: process.env.PATH,
        ...Object.fromEntries(WINDOWS.map(name => [name, process.env[name]])),
        HOME: own.home,
        USERPROFILE: own.home,
        CLAUDE_CONFIG_DIR: join(own.home, '.claude'),
        ANTHROPIC_BASE_URL: api,
        ANTHROPIC_API_KEY: 'sk-ant-not-a-real-key',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        DISABLE_AUTOUPDATER: '1',
      },
    },
  )

  const session: Session = { answers: [], cost: 0, log: '' }
  let asked = 0
  let running = 0
  let errors = ''
  let partial = ''
  let timer: NodeJS.Timeout | undefined
  const say = (what: object) => void child.stdin.write(`${JSON.stringify(what)}\n`)
  const ask = () => {
    const text = prompts[asked++]
    if (text === undefined) return void child.stdin.end()
    say({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null })
  }
  child.stderr.on('data', chunk => (errors += chunk))
  child.stdout.on('data', chunk => {
    partial += chunk
    const lines = partial.split('\n')
    partial = lines.pop()!
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line)
      if (event.subtype === 'background_tasks_changed') running = event.tasks.length
      if (event.request?.subtype === 'can_use_tool') {
        const { tool_name, input } = event.request
        const response = options.allows!(tool_name) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Not like that.' }
        say({ type: 'control_response', response: { subtype: 'success', request_id: event.request_id, response } })
      }
      if (event.type !== 'result') continue
      session.cost = event.total_cost_usd ?? session.cost
      if (event.origin === undefined) session.answers.push(event.result ?? event.subtype)
    }
    clearTimeout(timer)
    const isWaiting = running > 0 && !(options.isImpatient && asked < prompts.length)
    if (session.answers.length === asked && !isWaiting) timer = setTimeout(ask, QUIET_MS)
  })
  ask()
  const watch = setInterval(() => {
    if (!options.interruptWhen?.()) return
    clearInterval(watch)
    say({ type: 'control_request', request_id: 'esc', request: { subtype: 'interrupt' } })
  }, 20)

  const code = await new Promise<number | null>(done => child.on('close', done))
  clearInterval(watch)
  session.log = await readFile(debug, 'utf8').catch(() => '')
  if (session.answers.length < prompts.length) {
    const ours = session.log.split('\n').filter(line => line.includes('middle-manager:')).slice(-20)
    throw new Error(`Claude Code exited with ${code} after ${session.answers.length} of ${prompts.length} answers.\n${errors}\n${ours.join('\n')}`)
  }
  return session
}
