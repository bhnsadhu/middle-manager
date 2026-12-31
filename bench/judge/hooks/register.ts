import type { Register } from 'claude-code'

type Work = { system: string; schema: Record<string, unknown>; items: { key: string; prompt: string }[] }

/** `/judge in.json out.json`: one Haiku request per item, with the settings plugin/hooks/register.tsx uses. */
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'judge', description: 'Judge a file of prompts' })
    return next(e)
  })

  on('command.run', { command: 'judge' }, async ($, e) => {
    const [from, to] = e.args.split(' ') as [string, string]
    const { system, schema, items } = JSON.parse(await $.fs.read(from)) as Work
    const answers: Record<string, unknown> = {}
    const one = async () => {
      for (let item = items.pop(); item; item = items.pop()) {
        const start = await $.clock.now()
        const reply = await $.model.complete({ model: 'haiku', system, prompt: item.prompt, schema, maxTokens: 80, thinking: false, effort: 'low', timeoutMs: 20_000 })
        const { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens } = reply.usage
        answers[item.key] = {
          text: reply.isAnswered ? reply.text : reply.reason,
          input: input_tokens + cache_read_input_tokens + cache_creation_input_tokens,
          output: output_tokens,
          ms: (await $.clock.now()) - start,
        }
      }
    }
    await Promise.all(Array.from({ length: 5 }, one))
    await $.fs.write(to, JSON.stringify(answers))
    return { text: `${Object.keys(answers).length} judged` }
  })
}
