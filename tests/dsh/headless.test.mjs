import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const names = ['list', 'run', 'clear'].map(s => `mcp__cloak__cloak_${s}`)
const tools = names.map(name => ({ name, description: 'PRIVATE', parameters: {} }))
const options = { tools, messages: [{ role: 'system', content: [{ type: 'text', text: 'PRIVATE' }] }] }
const token = { name: 'MCP_TEST_TOKEN', kind: 'env' }

async function model(choices) {
  assert.ok(existsSync(new URL('./provider.mjs', import.meta.url)), 'add a test-only provider')
  const { createAdapter } = await import('./provider.mjs')
  return createAdapter(async prompt => {
    assert.doesNotMatch(prompt, /PRIVATE|secret-value/)
    return choices.shift()
  })
}

async function next(adapter, messages = options.messages) {
  const chunks = await Array.fromAsync(adapter.stream({ ...options, messages }))
  assert.equal(chunks.at(-1).type, 'finish')
  return chunks.find(c => c.type === 'block-end')?.block
}

test('test provider supplies only constrained calls and validates every returned result', async () => {
  const adapter = await model(['list', 'redact', 'list', 'nonzero', 'cancel', 'clear', 'list', 'finish'])
  const messages = [...options.messages]
  for (const [tool, value] of [
    ['list', []], ['run', { exit_code: 0, stdout: '[REDACTED:MCP_TEST_TOKEN]', stderr: '[REDACTED:MCP_TEST_TOKEN]' }],
    ['list', [token]], ['run', { exit_code: 9, stdout: '', stderr: '' }], ['run', 'Error: CANCELLED'], ['clear', { cleared: 1 }], ['list', []],
  ]) {
    const block = await next(adapter, messages)
    assert.equal(block.type, 'tool-call')
    assert.equal(block.name, `mcp__cloak__cloak_${tool}`)
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    messages.push({ role: 'tool', toolCallId: block.id, isError: typeof value === 'string', content: [{ type: 'text', text }] })
  }
  assert.deepEqual(await next(adapter, messages), { type: 'text', text: 'CLOAK_DIALOG_OK' })
})

test('invalid actions, missing declarations and unsafe tool results cannot be forwarded', async () => {
  const failed = { type: 'text', text: 'CLOAK_DIALOG_FAILED' }
  assert.deepEqual(await next(await model(['finish'])), failed)
  assert.deepEqual(await next(await model(['echo PRIVATE'])), failed)
  const adapter = await model(['list', 'finish'])
  const block = await next(adapter)
  assert.deepEqual(await next(adapter, [{ role: 'tool', toolCallId: block.id, content: [{ type: 'text', text: 'secret-value' }] }]), failed)
  const empty = await model(['list'])
  const chunks = await Array.fromAsync(empty.stream({ ...options, tools: [] }))
  assert.deepEqual(chunks.find(c => c.type === 'block-end')?.block, failed)
})

test('isolated headless launcher uses only the offline adapter and sanitized status markers', async () => {
  const script = join(import.meta.dirname, 'headless.mjs')
  assert.ok(existsSync(script), 'provide a driver without an installed account')
  const { parseChoice, patchFor, makeEnvironment } = await import('./headless.mjs')
  assert.equal(parseChoice('CLOAK_CHOOSE MASKED'), 'MASKED')
  for (const line of ['CLOAK_CHOOSE PRIVATE', 'noise', 'CLOAK_CHOOSE START PRIVATE']) assert.equal(parseChoice(line), undefined)
  const overlay = patchFor('isolated')
  assert.equal(overlay[0].config.provider, 'cloak-test')
  assert.equal(overlay.at(-1).insert[0].config.command, process.execPath)
  assert.match(overlay.at(-1).insert[0].config.args[0], /mcp-browser\.mjs$/)
  assert.equal(overlay.at(-1).insert[0].config.cwd, 'isolated')
  const env = makeEnvironment('isolated', { DSH_HOME: 'PRIVATE', DEEPSEEK_API_KEY: 'PRIVATE', OPENAI_API_KEY: 'PRIVATE', PATH: 'ok' })
  assert.equal(JSON.stringify(env).includes('PRIVATE'), false)
  assert.equal(env.DSH_TELEMETRY_DISABLED, '1')
  assert.match(execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8' }), /list.*redact.*clear.*finish/)
})
