import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const build = resolve(process.env.CLOAK_MCP_TEST_DIST ?? 'dist')
const entry = join(build, 'index.js')
const fixture = fileURLToPath(new URL('./mcp-browser.mjs', import.meta.url))
const env = { name: 'MCP_TEST_TOKEN' }
const key = { name: 'MCP_TEST_KEY', kind: 'file' }
const run = { description: 'one use', command: 'printf %s "$MCP_TEST_TOKEN"', secrets: [env] }
const text = response => response.content[0].text
const json = response => JSON.parse(text(response))

async function connect(t, withBrowser = false) {
  assert.ok(existsSync(entry), 'Build the cloak-mcp stdio entry point')
  const cwd = await mkdtemp(join(tmpdir(), 'cloak-mcp-test-'))
  const client = new Client({ name: 'local-test', version: '1' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: withBrowser ? [fixture, pathToFileURL(entry).href] : [entry],
    cwd,
    stderr: 'pipe',
    env: process.env.CLOAK_SHELL ? { CLOAK_SHELL: process.env.CLOAK_SHELL } : {},
  })
  const errors = []
  transport.stderr.on('data', chunk => errors.push(chunk.toString()))
  client.onerror = error => errors.push(error.message)
  t.after(async () => {
    await client.close()
    await rm(cwd, { recursive: true, force: true })
    assert.deepEqual(errors, [], 'Unexpected stderr or non-protocol stdout')
  })
  await client.connect(transport)
  const call = (name, args, signal) => client.callTool({ name, arguments: args }, undefined, { signal, timeout: 15000 })
  return { client, call, cwd }
}

test('stdio publishes three tools, reports an empty list and can clear an empty cache', async t => {
  const { client, call } = await connect(t)
  assert.equal(client.getServerVersion().name, 'cloak-mcp')
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['cloak_clear', 'cloak_list', 'cloak_run'])
  const { inputSchema, outputSchema } = tools.find(tool => tool.name === 'cloak_run')
  assert.deepEqual(Object.keys(inputSchema.properties).sort(), ['command', 'cwd', 'description', 'script_path', 'secrets', 'timeoutMs'])
  assert.equal(JSON.stringify(tools).includes('~standard'), false)
  assert.equal(inputSchema.additionalProperties, false)
  assert.deepEqual(inputSchema.required.sort(), ['description', 'secrets'])
  assert.deepEqual(inputSchema.oneOf, [{ required: ['command'] }, { required: ['script_path'] }])
  assert.deepEqual(outputSchema.required.sort(), ['exit_code', 'stderr', 'stdout'])
  assert.deepEqual((await call('cloak_list')).content, [{ type: 'text', text: '[]' }])
  assert.deepEqual(json(await call('cloak_clear', {})), { cleared: 0 })
})

test('unknown tool names are protocol errors without echoing the name', async t => {
  const { call } = await connect(t)
  await assert.rejects(call('fake-sensitive-tool-name', {}), error => {
    assert.equal(error.code, -32602)
    assert.match(error.message, /UNKNOWN_TOOL/)
    assert.doesNotMatch(error.message, /fake-sensitive-tool-name/)
    return true
  })
})

test('invalid arguments return a fixed tool error without echoing inputs', async t => {
  const { call } = await connect(t, true)
  const bad = 'fake-sensitive-unknown-field'
  for (const [name, args] of [
    ['cloak_run', { ...run, script_path: bad }], ['cloak_run', { ...run, [bad]: 1 }],
    ['cloak_run', { ...run, secrets: [{ name: 'BAD NAME' }] }], ['cloak_list', { [bad]: true }],
    ['cloak_clear', { name: '' }], ['cloak_clear', { [bad]: 1 }],
  ]) {
    const response = await call(name, args)
    assert.equal(response.isError, true)
    assert.equal(text(response), 'INVALID_INPUT')
    assert.equal(JSON.stringify(response).includes(bad), false)
  }
})

test('real loopback form supports one use, opt-in reuse, scoped clearing and user cancellation', async t => {
  const { call, cwd } = await connect(t, true)
  const first = await call('cloak_run', run)
  assert.deepEqual(first.structuredContent, { exit_code: 0, stdout: '[REDACTED:MCP_TEST_TOKEN]', stderr: '' })
  assert.deepEqual(json(first), first.structuredContent)
  assert.deepEqual(json(await call('cloak_list')), [])
  const result = await call('cloak_run', {
    ...run, secrets: [env, key], description: 'reuse',
    command: `printf %s "$MCP_TEST_TOKEN"; cat "$MCP_TEST_KEY" >&2; exit 9`,
  })
  assert.deepEqual(result.structuredContent, {
    exit_code: 9, stdout: '[REDACTED:MCP_TEST_TOKEN]', stderr: '[REDACTED:MCP_TEST_KEY]',
  })
  assert.deepEqual(json(result), result.structuredContent)
  assert.deepEqual(json(await call('cloak_list')), [{ ...env, kind: 'env' }, key])
  // This prompt would be cancelled if the reusable value were missing.
  assert.deepEqual((await call('cloak_run', { ...run, description: 'cancel' })).structuredContent, first.structuredContent)
  assert.deepEqual(json(await call('cloak_clear', env)), { cleared: 1 })
  assert.deepEqual(json(await call('cloak_list')), [key])
  const cancelled = await call('cloak_run', { ...run, description: 'cancel', command: 'printf launched > unexpected' })
  assert.equal(cancelled.isError, true)
  assert.equal(text(cancelled), 'CANCELLED')
  assert.equal(existsSync(join(cwd, 'unexpected')), false)
  assert.deepEqual(json(await call('cloak_clear')), { cleared: 1 })
  assert.deepEqual(json(await call('cloak_list')), [])
})

test('SDK cancellation closes a pending form and permits another call', { timeout: 20000 }, async t => {
  const { call, cwd } = await connect(t, true)
  const abort = new AbortController()
  const request = call('cloak_run', { ...run, description: 'wait' }, abort.signal)
  const rejected = assert.rejects(request)
  await t.waitFor(() => assert.ok(existsSync(join(cwd, 'form-ready'))), { timeout: 5000 })
  abort.abort()
  await rejected
  await t.waitFor(() => assert.ok(existsSync(join(cwd, 'form-closed'))), { timeout: 5000 })
  assert.deepEqual(json(await call('cloak_list')), [])
  assert.equal(text(await call('cloak_run', { ...run, description: 'cancel' })), 'CANCELLED')
})

for (const duration of ['15m', '1h']) {
  test(`${duration} reuse survives an SDK call, remains private and can be cleared`, async t => {
    const { call } = await connect(t, true)
    const result = await call('cloak_run', { ...run, description: duration })
    assert.deepEqual(result.structuredContent, { exit_code: 0, stdout: '[REDACTED:MCP_TEST_TOKEN]', stderr: '' })
    assert.deepEqual(json(await call('cloak_list')), [{ ...env, kind: 'env' }])
    assert.deepEqual((await call('cloak_run', { ...run, description: 'cancel' })).structuredContent, result.structuredContent)
    assert.deepEqual(json(await call('cloak_clear', env)), { cleared: 1 })
    assert.deepEqual(json(await call('cloak_list')), [])
  })
}

test('clearing a cached credential immediately closes a dependent form and prevents launch', async t => {
  const { call, cwd } = await connect(t, true)
  assert.equal((await call('cloak_run', { ...run, description: 'reuse' })).structuredContent.exit_code, 0)
  const pending = call('cloak_run', {
    ...run, secrets: [env, key], description: 'revoke', command: 'printf launched > unexpected',
  })
  const marker = join(cwd, 'ready')
  await t.waitFor(() => assert.deepEqual(JSON.parse(readFileSync(marker, 'utf8')), {
    missing: [key], reused: [env.name],
  }), { timeout: 5000 })
  assert.deepEqual(json(await call('cloak_clear', env)), { cleared: 1 })
  await t.waitFor(() => assert.ok(existsSync(join(cwd, 'form-closed'))), { timeout: 4000 })
  assert.equal(text(await pending), 'CANCELLED')
  assert.equal(existsSync(join(cwd, 'unexpected')), false)
  assert.deepEqual(json(await call('cloak_list')), [])
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`handling ${signal} closes the form and clears the process cache`, { timeout: 15000 }, async t => {
    const { call, cwd } = await connect(t, true)
    assert.equal((await call('cloak_run', { ...run, description: 'reuse' })).structuredContent.exit_code, 0)
    await assert.rejects(call('cloak_run', { ...run, description: signal, secrets: [key] }), /closed/i)
    assert.equal(readFileSync(join(cwd, 'cache-after-close'), 'utf8'), '[]')
  })
}

test('stdin EOF aborts the live command and cleans temporary keys before exit', { timeout: 20000 }, async t => {
  const { client, call, cwd } = await connect(t, true)
  const pending = call('cloak_run', { ...run, secrets: [key], command: 'printf %s "$MCP_TEST_KEY" > key-path; sleep 30' })
  const closed = assert.rejects(pending)
  const marker = join(cwd, 'key-path')
  await t.waitFor(() => assert.ok(existsSync(readFileSync(marker, 'utf8'))), { timeout: 8000 })
  const path = readFileSync(marker, 'utf8')
  await client.close()
  await closed
  assert.equal(existsSync(path), false)
})
