// Only for a disposable Web instance. Match fixed test phrases and never echo conversation text.
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { adapterFor } from './provider.mjs'

export const name = 'cloak-offline-web-test'
export const inject = ['llm']
const model = { id: 'sidebar', name: 'Cloak sidebar test', provider: 'cloak-web-test' }
const text = text => ({ type: 'text', text })
const token = { name: 'DEMO_API_KEY', kind: 'env' }
const demo = {
  description: '检查示例密钥 · 仅填虚构值',
  command: 'test -n "$DEMO_API_KEY" && printf OK',
  secrets: [token], timeoutMs: 5000,
}
const choices = new Map([
  ['cloak-test', ['cloak_run', demo]],
  ['cloak-strict', ['cloak_run', { ...demo, script_path: '', cwd: '' }]],
  ['cloak-multi', ['cloak_run', {
    description: '检查密钥与证书 · 仅填虚构值',
    command: 'test -n "$DEMO_API_KEY" && test -r "$DEMO_CERT" && printf OK',
    secrets: [token, { name: 'DEMO_CERT', kind: 'file' }], timeoutMs: 5000,
  }]],
  ['cloak-list', ['cloak_list', {}]], ['cloak-clear', ['cloak_clear', {}]],
  ['cloak-preview', ['cloak_test_prompt', { multi: false }]],
  ['cloak-preview-multi', ['cloak_test_prompt', { multi: true }]],
])

function outcome(result) {
  const message = result?.content?.[0]?.text
  if (/^(?:Error: )?(?:CANCELLED|SANDBOX_DENIED|INVALID_INPUT)$/.test(message)) return message.replace(/^Error: /, '')
  if (result?.isError) return 'FAILED'
  let data
  try { data = JSON.parse(message) } catch { return 'FAILED' }
  if (data?.exit_code === 0 && data.stdout === 'OK' && data.stderr === '') return 'OK'
  if (Array.isArray(data)) return data.length ? 'CACHED' : 'EMPTY'
  if (Number.isInteger(data?.cleared)) return 'CLEARED'
  if (data?.submitted === true) return 'SUBMITTED'
  if (data?.submitted === false) return 'CANCELLED'
  return 'FAILED'
}

export const webAdapter = adapterFor(model, ({ messages, tools, purpose }) => {
  const user = messages.findLastIndex(m => m.role === 'user' && m.source?.kind === 'user')
  const action = choices.get(messages[user]?.content?.[0]?.text?.trim())
  if (purpose || !action) return text('CLOAK_WEB_TEST_ONLY')
  const [name, args] = action
  if (!tools?.some(tool => tool.name === name)) return text('CLOAK_WEB_TOOL_UNAVAILABLE')
  const turn = messages.slice(user + 1)
  const previous = turn.find(m => m.role === 'assistant')?.content.find(c => c.type === 'tool-call')
  if (previous) {
    const result = turn.find(m => m.role === 'tool' && m.toolCallId === previous.id)
    return text(`CLOAK_WEB_${outcome(result)}`)
  }
  return { type: 'tool-call', id: randomUUID(), name, arguments: JSON.stringify(args) }
})

export function apply(ctx) {
  ctx.llm.registerAdapter([model.provider], webAdapter)
  const exit = ctx.get('appExit')
  if (!exit) throw Error('DISPOSABLE_WEB_ONLY')
  const input = createInterface({ input: process.stdin, terminal: false })
  input.on('line', line => { if (line === 'stop') exit(0) })
  input.on('close', () => exit(0))
  ctx.effect(() => () => { input.removeAllListeners('close'); input.close() })
}
