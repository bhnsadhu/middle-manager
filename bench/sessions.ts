/**
 * Downloads a sample of real Claude Code sessions and keeps what a replay needs: each prompt, the end of the
 * answer before it, whether it was planned first, and the token counts of every request it set off.
 *
 *   node bench/sessions.ts [how many]
 *
 * The sessions are SWE-chat's (https://arxiv.org/abs/2604.20779, ODC-BY): people working on their own
 * repositories who agreed to share. They stay in bench/cache, which is not committed.
 */
import { createWriteStream, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { typed } from '../plugin/engine/need.ts'

export type Request = {
  at: number
  model: string
  prompt: number
  read: number
  output: number
  /** What its tool call led to: Claude went into plan mode, or its plan was approved. */
  then?: 'planning' | 'building'
}
export type Prompt = {
  /** What the person typed, or undefined when the turn started on its own: a report, a hook, a restart. */
  text?: string
  /** For a slash command, what its skill says to do. */
  skill?: string
  /** The end of the answer before it. */
  before: string
  /** The conversation was compacted right before this. */
  isCompacted: boolean
  /** It was typed in plan mode. */
  isPlan?: true
  requests: Request[]
}
export type Session = { id: string; prompts: Prompt[] }

const DATASET = 'cfahlgren1/SWE-chat'
const CACHE = join(import.meta.dirname, 'cache')
const FILE = join(CACHE, 'sessions.jsonl')
const TOO_BIG = 25e6

export const hash = (text: string) => {
  let value = 2166136261
  for (const letter of text) value = Math.imul(value ^ letter.charCodeAt(0), 16777619)
  return value >>> 0
}

/** The half of the sessions the policy's constants were set on. Results are reported on the other half. */
export const isForFitting = (session: Session) => hash(`split${session.id}`) % 2 === 0

export async function load(): Promise<Session[]> {
  const lines = (await readFile(FILE, 'utf8')).trim().split('\n')
  return lines.map(line => JSON.parse(line) as Session).sort((a, b) => (a.id < b.id ? -1 : 1))
}

const STARTED_ALONE = /^\s*(<(?!command-(name|message)>)|This session is being continued|\[Request interrupted|Caveat: The messages below)/

type Block = { type: string; text?: string; thinking?: string; input?: unknown; id?: string; name?: string; tool_use_id?: string; is_error?: boolean }
const textOf = (content: string | Block[]) =>
  typeof content === 'string' ? content : content.flatMap(block => (block.type === 'text' ? [block.text ?? ''] : [])).join('\n')
/** Older transcripts logged an answer's size before it was finished, so its text is counted as well. */
const writtenIn = (content: Block[]) =>
  content.reduce((sum, { type, text = '', thinking = '', input }) => sum + text.length + thinking.length + (type === 'tool_use' ? JSON.stringify(input ?? {}).length + 40 : 0), 0) / 3.6

function reduce(id: string, transcript: string): Session {
  const prompts: Prompt[] = []
  const byMessage = new Map<string, Request & { text: number }>()
  const turning = new Map<string | undefined, { request: Request; then: Request['then'] }>()
  let before = ''
  for (const line of transcript.split('\n').filter(Boolean)) {
    const row = JSON.parse(line)
    if (row.isSidechain) continue
    const content = row.message?.content
    const results: Block[] = Array.isArray(content) ? content.filter(block => block.type === 'tool_result') : []
    for (const { tool_use_id, is_error } of results) {
      const turn = turning.get(tool_use_id)
      if (turn && !is_error) turn.request.then = turn.then
    }
    if (row.type === 'user' && content && results.length === 0) {
      const text = textOf(content)
      const last = prompts.at(-1)
      if (row.isMeta) {
        if (last?.text?.startsWith('/') && last.requests.length === 0) last.skill = text.slice(0, 6000)
        continue
      }
      prompts.push({
        text: text.trim() === '' || STARTED_ALONE.test(text) ? undefined : typed(text).slice(0, 6000),
        before: before.slice(-1000),
        isCompacted: text.startsWith('This session is being continued'),
        ...(row.permissionMode === 'plan' ? { isPlan: true } : {}),
        requests: [],
      })
    } else if (row.type === 'assistant' && prompts.length > 0 && row.message.model !== '<synthetic>') {
      const { usage, model, id: message } = row.message
      if (!usage || !message) continue
      const text = textOf(content)
      if (text.trim()) before = text
      let request = byMessage.get(message)
      if (!request) {
        const read = usage.cache_read_input_tokens ?? 0
        request = { at: Date.parse(row.timestamp), model, prompt: (usage.input_tokens ?? 0) + read + (usage.cache_creation_input_tokens ?? 0), read, output: 0, text: 0 }
        byMessage.set(message, request)
        prompts.at(-1)!.requests.push(request)
      }
      for (const { id: call, name } of content as Block[]) {
        if (name === 'EnterPlanMode') turning.set(call, { request, then: 'planning' })
        if (name === 'ExitPlanMode') turning.set(call, { request, then: 'building' })
      }
      request.text += writtenIn(content)
      request.output = Math.round(Math.max(request.output, usage.output_tokens ?? 0, request.text))
    }
  }
  return { id, prompts: prompts.filter(prompt => prompt.requests.length > 0) }
}

async function download(count: number) {
  type Entry = { type: string; path: string; size: number }
  const files: Entry[] = []
  let page: string | undefined = `https://huggingface.co/api/datasets/${DATASET}/tree/main/traces?limit=1000`
  while (page) {
    const response = await fetch(page)
    files.push(...((await response.json()) as Entry[]).filter(entry => entry.type === 'file' && entry.size < TOO_BIG))
    page = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1]
  }
  const sample = files.sort((a, b) => hash(a.path) - hash(b.path)).slice(0, count)
  mkdirSync(CACHE, { recursive: true })
  const out = createWriteStream(FILE)
  let kept = 0
  const fetchOne = async ({ path }: Entry) => {
    const response = await fetch(`https://huggingface.co/datasets/${DATASET}/resolve/main/${encodeURI(path)}`)
    if (!response.ok) throw new Error(`${path}: ${response.status}`)
    const session = reduce(path.replace(/^traces\/|\.jsonl$/g, ''), await response.text())
    if (!session.prompts.some(prompt => prompt.text)) return
    out.write(`${JSON.stringify(session, (key, value) => (key === 'text' && typeof value === 'number' ? undefined : value))}\n`)
    kept += 1
  }
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      for (let entry = sample.pop(); entry; entry = sample.pop()) await fetchOne(entry).catch(error => console.error(String(error)))
    }),
  )
  await new Promise<void>(done => out.end(done))
  console.log(`${kept} sessions of ${files.length} kept in ${FILE}`)
}

if (import.meta.main) await download(Number(process.argv[2] ?? 700))
