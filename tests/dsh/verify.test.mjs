import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const fixture = new URL('./check.mjs', import.meta.url)
const overlay = new URL('./web.patch.yml', import.meta.url)

test('DSH patch points to the local stdio binary and never forwards configuration or credentials', () => {
  const script = join(root, 'scripts', 'dsh-patch.mjs')
  assert.ok(existsSync(script), 'provide a portable DSH overlay generator')
  const text = execFileSync(process.execPath, [script], {
    cwd: import.meta.dirname, encoding: 'utf8', env: { CLOAK_DEMO_ONCE: '1', TEST_TOKEN: 'fictional' },
  })
  assert.deepEqual(JSON.parse(text), [{ insert: [{
    id: 'mcp-cloak', name: '@deepseek-ai/dsh-mcp-client', config: {
      serverName: 'cloak', transport: 'stdio', command: process.execPath,
      cwd: resolve(root), args: [join(root, 'dist', 'index.js')],
      toolCallTimeoutMs: 330000, startupTimeoutMs: 30000, failOnStartupError: true,
    },
  }] }])
})

test('optional DSH Web verifier keeps the login URL out of stdout', () => {
  assert.ok(existsSync(overlay), 'provide the optional isolated Web overlay')
  const text = readFileSync(overlay, 'utf8')
  assert.match(text, /printUrl: false/)
  assert.match(text, /name: ['"]\.\/check\.mjs['"]/)
  assert.doesNotMatch(text, /DSH_HOME|credentials|auth|\.env|trustedHosts|\.\.\//)
})

async function verify(t, flag, outcome, { local = true, lists = [[], []] } = {}) {
  assert.ok(existsSync(fixture), 'provide the isolated DSH smoke test')
  const previous = process.env.CLOAK_DEMO_ONCE
  if (flag === undefined) delete process.env.CLOAK_DEMO_ONCE
  else process.env.CLOAK_DEMO_ONCE = flag
  t.after(() => {
    if (previous === undefined) delete process.env.CLOAK_DEMO_ONCE
    else process.env.CLOAK_DEMO_ONCE = previous
  })
  const calls = [], lines = []
  const { apply } = await import(`./check.mjs?case=${encodeURIComponent(t.name)}`)
  t.mock.method(console, 'log', line => lines.push(line))
  const ctx = {
    loader: { await: async () => {} },
    webApp: { getAdvertisedUrl: () => `http://${local ? '127.0.0.1' : 'example.invalid'}:18888/path?fake=private#private` },
    effect: fn => t.after(fn()),
    tools: {
      async execute({ calls: [call] }) {
        assert.equal(call.type, 'tool-call')
        calls.push([call.name, JSON.parse(call.arguments)])
        const error = call.name.endsWith('_run') && outcome !== 'OK'
        const value = call.name.endsWith('_list') ? lists.shift() : call.name.endsWith('_clear')
          ? { cleared: 1 } : { exit_code: 0, stdout: 'OK', stderr: '' }
        const text = error ? `Error: ${outcome}` : JSON.stringify(value)
        return { results: [{ result: { isError: error, content: [{ type: 'text', text }] } }] }
      },
    },
  }
  assert.equal(apply(ctx), undefined)
  apply(ctx)
  await t.waitFor(() => assert.ok(lines.length && (flag !== '1' || lines.at(-1).includes('DEMO_') || lines.at(-1).includes('FAILED'))), { timeout: 5000 })
  assert.doesNotMatch(lines.join(' '), /private|fake/)
  return { calls, lines }
}

for (const flag of [undefined, 'true']) {
  test(`startup calls only cloak_list with flag=${flag}`, async t => {
    const { calls, lines } = await verify(t, flag)
    assert.deepEqual(calls, [['mcp__cloak__cloak_list', {}]])
    assert.deepEqual(lines, ['CLOAK_DSH_LIST_OK http://127.0.0.1:18888'])
  })
}

test('reject remote origins and never invoke any tools', async t => {
  const { calls, lines } = await verify(t, '1', 'OK', { local: false })
  assert.deepEqual(calls, [])
  assert.deepEqual(lines, ['CLOAK_DSH_LIST_FAILED'])
})

test('refuse an existing cache before requesting demo input', async t => {
  const { calls, lines } = await verify(t, '1', 'OK', { lists: [[{ name: 'private' }]] })
  assert.deepEqual(calls, [['mcp__cloak__cloak_list', {}]])
  assert.deepEqual(lines, ['CLOAK_DSH_LIST_FAILED'])
})

for (const [status, expected] of [['OK', 'OK'], ['CANCELLED', 'CANCELLED'], ['PROMPT_TIMEOUT', 'TIMEOUT'], ['fake', 'FAILED'], ['uncleared', 'CLEANUP_FAILED']]) {
  test(`run once, clear only the synthetic name, verify empty cache after ${status}`, async t => {
    const { calls, lines } = await verify(t, '1', status, { lists: [[], status === 'uncleared' ? [{}] : []] })
    assert.equal(lines.at(-1), `CLOAK_DSH_DEMO_${expected}`)
    assert.deepEqual(calls.map(([name]) => name), ['list', 'run', 'clear', 'list'].map(x => `mcp__cloak__cloak_${x}`))
    assert.equal(calls[1][1].command, 'test -n "$DEMO_API_KEY" && printf OK')
    assert.deepEqual(calls[1][1].secrets, [{ name: 'DEMO_API_KEY', kind: 'env' }])
    assert.deepEqual(calls[2][1], { name: 'DEMO_API_KEY' })
  })
}
