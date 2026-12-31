import http from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A stand-in for the Claude API. It answers by script, keeps a prompt cache per model the way the real one
 * does, and remembers every request so a test can check which model was asked, how hard, and what it re-read.
 *
 * A prompt scripts its own answers: `[[2M]]` is what the judge will say, `[[tools:3]]` makes the model call
 * three tools first, `[[fail:3]]` three that fail, `[[ask:3]]` three that need the person's permission,
 * `[[agent:Explore:1S]]` starts a subagent on a job the judge will call 1S, `[[plan:2L]]` makes a plan first that the
 * judge will call 2L, and `[[slow:900]]` makes an answer take 900 ms: the subagents' if there are any.
 */
export type Sent = {
  kind: 'judge' | 'main' | 'agent' | 'compaction' | 'other'
  model: string
  effort: string | undefined
  prompt: string
  read: number
  written: number
  output: number
  status: number
  /** Whether it asks the API to check tool calls for danger, which is what auto mode rests on. */
  isGuarded: boolean
  /** What the last tool call came back with. */
  said: string
}

export type Api = AsyncDisposable & { url: string; sent: Sent[] }

type Options = {
  /** Models that answer with an error, by the status they answer with: 404 and 403 for one this account can't use, 429 for a reached limit. */
  refuse?: Record<string, 403 | 404 | 429>
  /** What happens when the judge is asked: it answers, errors, or never replies. */
  judge?: 'answers' | 'errors' | 'hangs'
}

type Block = { type: string; text?: string; content?: unknown; [key: string]: unknown }
type Body = {
  model: string
  stream?: boolean
  system?: string | Block[]
  tools?: Block[]
  messages: { role: string; content: string | Block[] }[]
  output_config?: { effort?: string }
  safeguards?: { type: string }[]
}

/** What Claude Code has a model call to make a plan, in this order. */
const PLANNING = ['EnterPlanMode', 'Write', 'ExitPlanMode']

const blocksOf = (content: string | Block[]): Block[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : content)
const tokens = (text: string) => Math.ceil(text.length / 4)

/** The request as the cache sees it: tools, system prompt, then each block of each message, in order. */
const prefixOf = (body: Body) =>
  [
    ...(body.tools ?? []),
    ...blocksOf(body.system ?? []),
    ...body.messages.flatMap(message => blocksOf(message.content).map(block => ({ role: message.role, ...block }))),
  ].map(block => JSON.stringify({ ...block, cache_control: undefined }))

const shared = (a: string[], b: string[]) => {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

export async function startApi(options: Options = {}): Promise<Api> {
  const sent: Sent[] = []
  const caches = new Map<string, string[][]>()
  let id = 0

  const server = http.createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    const path = request.url!.split('?')[0]!
    const json = (status: number, value: unknown, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers })
      response.end(JSON.stringify(value))
    }
    if (path.endsWith('/count_tokens')) return json(200, { input_tokens: 1000 })
    if (!path.endsWith('/v1/messages')) return json(404, { type: 'error', error: { type: 'not_found_error', message: path } })

    const body = JSON.parse(raw) as Body
    const system = JSON.stringify(body.system ?? '')
    const typed = body.messages
      .filter(message => message.role === 'user')
      .flatMap(message => blocksOf(message.content))
      .filter(block => block.type === 'text' && !block.text!.includes('<system-reminder>'))
      .map(block => block.text!)
    const kind: Sent['kind'] = system.includes('You assign work inside a coding assistant')
      ? 'judge'
      : (body.tools?.length ?? 0) < 3
        ? 'other'
        : typed.at(-1)?.includes('<summary>')
          ? 'compaction'
          : typed[0]?.startsWith('AS_AGENT')
            ? 'agent'
            : 'main'
    const prompt = typed.at(-1) ?? ''

    const prefix = prefixOf(body)
    const known = caches.get(body.model) ?? []
    const best = known.reduce((most, cached) => Math.max(most, shared(cached, prefix)), 0)
    const read = tokens(prefix.slice(0, best).join(''))
    const written = tokens(prefix.slice(best).join(''))
    const isGuarded = body.safeguards?.some(({ type }) => type === 'dangerous_tool_use') ?? false
    const said = JSON.stringify(body.messages.flatMap(message => blocksOf(message.content)).findLast(block => block.type === 'tool_result')?.content ?? '')
    const record: Sent = { kind, model: body.model, effort: body.output_config?.effort, prompt, read, written, output: 0, status: 200, isGuarded, said }
    sent.push(record)

    const refusal = Object.entries(options.refuse ?? {}).find(([model]) => body.model.includes(model))?.[1]
    if (refusal) {
      record.status = refusal
      const type = { 403: 'permission_error', 404: 'not_found_error', 429: 'rate_limit_error' }[refusal]
      return json(refusal, { type: 'error', error: { type, message: `model: ${body.model}` } }, { 'x-should-retry': 'false' })
    }
    if (kind === 'judge' && options.judge === 'hangs') return
    if (kind === 'judge' && options.judge === 'errors') {
      record.status = 400
      return json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'no' } })
    }
    caches.set(body.model, [...known.slice(-20), prefix])

    // What to say: scripted by the newest prompt, counting the tool results that came after it.
    const flat = body.messages.flatMap(message => blocksOf(message.content).map(block => ({ role: message.role, block })))
    const from = flat.findLastIndex(({ role, block }) => role === 'user' && block.type === 'text' && /\[\[/.test(block.text!))
    const script = flat[from]?.block.text ?? ''
    const calls = flat.slice(from + 1).flatMap(({ block }) => (block.type === 'tool_use' ? [String(block.name)] : []))
    const done = calls.filter(name => !PLANNING.includes(name)).length
    const wants = (what: string) => new RegExp(`\\[\\[${what}:([\\w-]+)(?::(\\w+))?\\]\\]`).exec(script)
    const agents = [...script.matchAll(/\[\[agent:([\w-]+):(\w\w)(?::(\w+))?\]\]/g)]
    const slow = kind === 'agent' || (kind === 'main' && agents.length === 0) ? Number(wants('slow')?.[1] ?? 0) : 0
    if (slow) await new Promise(done => setTimeout(done, slow))

    let content: Block[] = [{ type: 'text', text: `Answered by ${body.model}.` }]
    if (kind === 'judge') {
      const verdict = /\[\[([1-4][SML])\]\]/.exec(typed.join('\n').split('<request>').at(-1) ?? '')?.[1]
      content = [{ type: 'text', text: JSON.stringify({ work: 'do as it says', verdict: verdict ?? '1S' }) }]
    } else if (kind === 'compaction') {
      content = [{ type: 'text', text: '<summary>We did as the prompts said.</summary>' }]
    } else if (kind === 'main' && agents.length > 0 && done === 0) {
      content = agents.map(([, type, verdict, model], i) => ({
        type: 'tool_use',
        id: `toolu_agent_${++id}_${i}`,
        name: 'Agent',
        input: {
          description: `piece ${i + 1}`,
          prompt: `AS_AGENT do piece ${i + 1} [[${verdict}]] ${/\[\[slow:\d+\]\]/.exec(script)?.[0] ?? ''}`,
          subagent_type: type,
          ...(model ? { model } : {}),
        },
      }))
    } else if (kind === 'main' && wants('plan') && !calls.includes('ExitPlanMode')) {
      // Plan mode is on when Claude Code has said which file the plan goes in.
      const file = flat.map(({ block }) => /\S+[\\/]plans[\\/][\w-]+\.md/.exec(block.text ?? '')?.[0]).find(Boolean)
      const [name, input] = !file
        ? ['EnterPlanMode', {}]
        : calls.includes('Write')
          ? ['ExitPlanMode', {}]
          : ['Write', { file_path: file, content: `Do it like this. [[${wants('plan')![1]}]]` }]
      content = [{ type: 'tool_use', id: `toolu_${++id}`, name, input }]
    } else if (done < Number(wants('tools')?.[1] ?? 0)) {
      content = [{ type: 'tool_use', id: `toolu_${++id}`, name: 'Bash', input: { command: `echo step ${done}`, description: 'Say a step' } }]
    } else if (done < Number(wants('fail')?.[1] ?? 0)) {
      content = [{ type: 'tool_use', id: `toolu_${++id}`, name: 'Bash', input: { command: `echo "rejected ${done}: permission denied" >&2; exit 1`, description: 'Fail' } }]
    } else if (done < Number(wants('ask')?.[1] ?? 0)) {
      content = [{ type: 'tool_use', id: `toolu_${++id}`, name: 'Bash', input: { command: `touch file-${done}`, description: 'Make a file' } }]
    }

    const output = kind === 'judge' ? 4 : tokens(JSON.stringify(content))
    record.output = output
    const usage = {
      input_tokens: 0,
      cache_read_input_tokens: read,
      cache_creation_input_tokens: written,
      cache_creation: { ephemeral_5m_input_tokens: written, ephemeral_1h_input_tokens: 0 },
      output_tokens: output,
      service_tier: 'standard',
    }
    const stop_reason = content[0]!.type === 'tool_use' ? 'tool_use' : 'end_turn'
    const message = { id: `msg_${++id}`, type: 'message', role: 'assistant', model: body.model, content: [] as Block[], stop_reason: null, stop_sequence: null, usage }
    if (!body.stream) return json(200, { ...message, content, stop_reason })

    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const event = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    event('message_start', { message })
    content.forEach((block, index) => {
      const isText = block.type === 'text'
      event('content_block_start', { index, content_block: isText ? { type: 'text', text: '' } : { ...block, input: {} } })
      event('content_block_delta', {
        index,
        delta: isText ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
      })
      event('content_block_stop', { index })
    })
    // The real one says all of these again at the end, only not how long the cache lasts.
    const { cache_creation: _, service_tier: __, ...counts } = usage
    event('message_delta', { delta: { stop_reason, stop_sequence: null }, usage: counts })
    event('message_stop', {})
    response.end()
  })

  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sent,
    [Symbol.asyncDispose]: () =>
      new Promise(done => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  }
}
