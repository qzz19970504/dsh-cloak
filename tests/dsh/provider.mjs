// Local test adapter only. The operator selects a closed set of actions, never arbitrary text.
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { isDeepStrictEqual } from 'node:util'

export const name = 'cloak-test-provider'
export const inject = ['llm']
const testModel = { id: 'manual', name: 'Manual Cloak test', provider: 'cloak-test' }
const token = { name: 'MCP_TEST_TOKEN', kind: 'env' }
const prefix = 'mcp__cloak__cloak_'
const tools = ['list', 'run', 'clear'].map(tool => prefix + tool)
const actions = new Map([
  ['list', ['list', {}]],
  ['redact', ['run', {
    description: 'reuse', secrets: [token],
    command: 'printf %s "$MCP_TEST_TOKEN"; printf %s "$MCP_TEST_TOKEN" >&2',
  }]],
  ['nonzero', ['run', { description: 'reuse', secrets: [token], command: 'exit 9' }]],
  ['cancel', ['run', { description: 'cancel', secrets: [{ name: 'MCP_TEST_CANCEL' }], command: 'exit 77' }]],
  ['clear', ['clear', { name: token.name }]],
])

function classify(action, result) {
  if (result?.content?.length !== 1 || result.content[0].type !== 'text') return
  const text = result.content[0].text
  if (result.isError) return action === 'cancel' && /^(?:Error: )?CANCELLED$/.test(text) ? 'CANCELLED' : undefined
  let data
  try { data = JSON.parse(text) } catch { return }
  const is = expected => isDeepStrictEqual(data, expected)
  const masked = '[REDACTED:MCP_TEST_TOKEN]'
  if (action === 'list' && is([])) return 'EMPTY'
  if (action === 'list' && is([token])) return 'CACHED'
  if (action === 'redact' && is({ exit_code: 0, stdout: masked, stderr: masked })) return 'MASKED'
  if (action === 'nonzero' && is({ exit_code: 9, stdout: '', stderr: '' })) return 'EXIT_9'
  if (action === 'clear' && is({ cleared: 1 })) return 'CLEARED'
}

export function createAdapter(choose) {
  const seen = new Set()
  let previous
  async function decide({ tools: offered, messages, signal, purpose }) {
    const finish = ok => ({ type: 'text', text: ok ? 'CLOAK_DIALOG_OK' : 'CLOAK_DIALOG_FAILED' })
    if (purpose || !tools.every(name => offered?.some(tool => tool.name === name))) return finish(false)
    const result = previous && messages.findLast(m => m.role === 'tool' && m.toolCallId === previous.id)
    const state = previous ? classify(previous.action, result) : 'START'
    if (!state) return finish(false)
    seen.add(state)
    const action = await choose(state, signal)
    if (action === 'finish') {
      return finish(state === 'EMPTY' && ['MASKED', 'CACHED', 'EXIT_9', 'CANCELLED', 'CLEARED'].every(s => seen.has(s)))
    }
    if (!actions.has(action)) return finish(false)
    const [tool, args] = actions.get(action)
    previous = { action, id: randomUUID() }
    return { type: 'tool-call', id: previous.id, name: prefix + tool, arguments: JSON.stringify(args) }
  }
  return adapterFor(testModel, decide)
}

export function adapterFor(model, decide) {
  async function* stream(options) {
    const block = await decide(options)
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } }
    yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } }
  }
  return {
    providerInfo: id => ({ id, name: 'Cloak offline test' }), providerRetryPolicy: () => undefined,
    imageRequestPricing: () => undefined, listModels: async () => [model],
    resolveModel: async () => model, prepareCall: async () => ({ model, stream }), stream,
  }
}

export function apply(ctx) {
  ctx.llm.registerAdapter(['cloak-test'], createAdapter(async (state, signal) => {
    const input = createInterface({ input: process.stdin, output: process.stderr, terminal: false })
    try {
      const timeout = AbortSignal.timeout(180_000)
      const answer = await input.question(`CLOAK_CHOOSE ${state}\n`, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      return answer.trim()
    } finally { input.close() }
  }))
}
