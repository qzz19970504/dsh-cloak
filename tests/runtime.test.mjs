import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'

const input = { description: 'fixture', command: 'printf ok', secrets: [{ name: 'DUMMY' }] }
async function runtime(prompt) {
  assert.ok(existsSync('dist/cloak.js'), 'build runtime before running tests')
  const { Cloak } = await import('../dist/cloak.js')
  return new Cloak(prompt)
}

test('reject unsafe inputs and malformed credential batches before execution', async () => {
  const cloak = await runtime(async () => assert.fail('should not prompt'))
  for (const extra of [
    { command: ' ' }, { description: '' }, { cwd: 'bad\0dir' }, { unknown: true },
    { timeoutMs: 0 }, { timeoutMs: 600001 }, { timeoutMs: 1.5 },
    { secrets: [] }, { secrets: [{ name: 'PATH' }] }, { secrets: [{ name: 'node_options' }] },
    { secrets: [{ name: 'LD_PRELOAD' }] }, { secrets: [{ name: 'TOKEN' }, { name: 'token' }] },
    { secrets: [{ name: 'TOKEN', value: 'not-an-argument' }] },
  ]) await assert.rejects(cloak.run({ ...input, ...extra }), { message: 'INVALID_INPUT' })
  for (const values of [[], [''], ['x', 'y'], ['bad\0secret'], ['a'.repeat(65537)]]) {
    const invalid = await runtime(async () => ({ values, reuse: true }))
    await assert.rejects(invalid.run(input), { message: 'INVALID_CREDENTIAL' })
    assert.deepEqual(invalid.list(), [])
  }
})

test('abort prompt, reject overlap, never forward arbitrary prompt errors or cancellation reasons', async () => {
  const controller = new AbortController()
  let attempts = 0
  const cloak = await runtime(async () => {
    if (attempts++ === 0) return new Promise(() => {})
    if (attempts === 2) throw Error('not for client')
    throw Error('PROMPT_TIMEOUT')
  })
  const pending = cloak.run(input, controller.signal)
  await assert.rejects(cloak.run(input), { message: 'BUSY' })
  controller.abort(Error('not public'))
  await assert.rejects(pending, { message: 'CANCELLED' })
  await assert.rejects(cloak.run(input, controller.signal), { message: 'CANCELLED' })
  await assert.rejects(cloak.run(input), { message: 'PROMPT_UNAVAILABLE' })
  await assert.rejects(cloak.run(input), { message: 'PROMPT_TIMEOUT' })
})

test('a one-time batch is forgotten, and host credentials do not enter Bash', async t => {
  const name = 'CLOAK_DUMMY_HOST_KEY'
  process.env[name] = 'fake-external-value'
  t.after(() => { delete process.env[name] })
  let prompts = 0
  const cloak = await runtime(async () => ({ values: [`test-${++prompts}`], reuse: false }))
  for (let i = 0; i < 2; ++i) {
    const result = await cloak.run({ ...input, command: 'test -z "${CLOAK_DUMMY_HOST_KEY+x}" && printf %s "$DUMMY"' })
    assert.deepEqual(result, { exit_code: 0, stdout: '[REDACTED:DUMMY]', stderr: '' })
  }
  assert.equal(prompts, 2)
})

test('deterministic output chunks hide full, wrapped Base64 and boundary-spanning tokens', async () => {
  const { Output, masks } = await import('../dist/output.js')
  const value = 'fake-credential-long-'.repeat(8) + 'end'
  const rules = masks([{ name: 'DUMMY', kind: 'env', value }])
  const base64 = Buffer.from(value).toString('base64')
  for (const text of [value, base64, base64.match(/.{1,76}/g).join('\n')]) {
    const stream = new Output(rules)
    stream.push(Buffer.from(text.slice(0, 3)))
    stream.push(Buffer.from(text.slice(3)))
    stream.push(Buffer.alloc(16384 - text.length - 12, 46))
    stream.push(Buffer.from(text.slice(0, 8)))
    stream.push(Buffer.from(text.slice(8)))
    const result = stream.finish()
    assert.ok(result.startsWith('[REDACTED:DUMMY]'))
    assert.ok(result.endsWith('[REDACTED:DUMMY]\n[TRUNCATED]'))
    assert.ok(!result.includes(text.slice(0, 4)))
    assert.ok(Buffer.byteLength(result) <= 16384)
  }
})

test('redaction that shortens output must not leave a partially decoded character at the input cap', async () => {
  const { Output, masks } = await import('../dist/output.js')
  const value = 'fictional-key-'.repeat(8)
  const stream = new Output(masks([{ name: 'DUMMY', kind: 'env', value }]))
  stream.push(Buffer.from(value))
  stream.push(Buffer.alloc(16384 - value.length - 1, 46))
  stream.push(Buffer.from('你'))
  const result = stream.finish()
  assert.ok(result.endsWith('.\n[TRUNCATED]'))
  assert.ok(!result.includes('\uFFFD'))
})

test('shell preserves path-shaped env values consumed by native programs', async () => {
  const cloak = await runtime(async () => ({ values: ['/mock-root/mock-value:/fake-second/item'], reuse: false }))
  const result = await cloak.run({ ...input, command: `node -e 'process.stdout.write(process.env.DUMMY)'` })
  assert.deepEqual(result, { exit_code: 0, stdout: '[REDACTED:DUMMY]', stderr: '' })
})

test('the aggregate byte limit includes reused credentials and rejects new batches atomically', async () => {
  const first = 'a'.repeat(8192)
  const cloak = await runtime(async ({ missing }) => ({ values: missing.map(({ name }) => name === 'DUMMY' ? first : '文'.repeat(21845)), reuse: true }))
  await cloak.run(input)
  const extra = Array.from({ length: 4 }, (_, index) => ({ name: `FAKE_${index}`, kind: 'file' }))
  await assert.rejects(cloak.run({ ...input, secrets: [...input.secrets, ...extra] }), { message: 'INVALID_CREDENTIAL' })
  assert.deepEqual(cloak.list(), [{ name: 'DUMMY', kind: 'env' }])
})

test('a bare script name resolves only within cwd even if a namesake is on PATH', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'runtime-script-'))
  const bin = mkdtempSync(join(tmpdir(), 'runtime-bin-'))
  const previous = process.env.PATH
  t.after(() => {
    process.env.PATH = previous
    for (const dir of [cwd, bin]) rmSync(dir, { recursive: true, force: true })
  })
  const script_path = 'cloak-test-namesake.sh'
  writeFileSync(join(bin, script_path), 'printf wrong-path', { mode: 0o700 })
  process.env.PATH = bin + delimiter + previous
  const cloak = await runtime(async () => ({ values: ['fake-only'], reuse: false }))
  const spec = { ...input, command: undefined, script_path, cwd }
  const missing = await cloak.run(spec)
  assert.equal(missing.stdout, '')
  assert.notEqual(missing.exit_code, 0)
  writeFileSync(join(cwd, script_path), 'printf correct-cwd')
  assert.deepEqual(await cloak.run(spec), { exit_code: 0, stdout: 'correct-cwd', stderr: '' })
})

test('configured invalid shell is not silently ignored', async t => {
  const previous = process.env.CLOAK_SHELL
  t.after(() => {
    if (previous === undefined) delete process.env.CLOAK_SHELL
    else process.env.CLOAK_SHELL = previous
  })
  const cloak = await runtime(async () => ({ values: ['test-only'], reuse: false }))
  process.env.CLOAK_SHELL = join(tmpdir(), 'cloak-nonexistent-shell')
  await assert.rejects(cloak.run(input), { message: 'SHELL_UNAVAILABLE' })
})

test('independent launch resolves Bash without any OPS-specific PATH entries on Windows', { skip: process.platform !== 'win32' }, async t => {
  const envPath = process.env.PATH
  const shell = process.env.CLOAK_SHELL
  t.after(() => {
    process.env.PATH = envPath
    if (shell !== undefined) process.env.CLOAK_SHELL = shell
  })
  process.env.PATH = [dirname(process.execPath), join(process.env.SystemRoot, 'System32')].join(';')
  delete process.env.CLOAK_SHELL
  const cloak = await runtime(async () => ({ values: ['dummy-token'], reuse: false }))
  const result = await cloak.run({ ...input, command: 'test -n "$BASH_VERSION" && printf %s "$DUMMY" | tr -d " "' })
  assert.deepEqual(result, { exit_code: 0, stdout: '[REDACTED:DUMMY]', stderr: '' })
})

test('execution cancellation reaps nested work and removes its temporary file', { timeout: 12000 }, async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'runtime-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const controller = new AbortController()
  const cloak = await runtime(async () => ({ values: ['dummy file'], reuse: false }))
  const command = `node -e 'require("node:fs").writeFileSync("ready",JSON.stringify({path: process.env.DUMMY, pid: process.pid}));setTimeout(()=>{},5000)' & wait`
  const pending = cloak.run({ ...input, cwd, command, secrets: [{ name: 'DUMMY', kind: 'file' }] }, controller.signal)
  const ready = join(cwd, 'ready')
  const settled = pending.then(() => true, () => true)
  const deadline = Date.now() + 5000
  while (!existsSync(ready) && Date.now() < deadline) {
    if (await Promise.race([settled, wait(20, false)])) break
  }
  controller.abort()
  await assert.rejects(pending, { message: 'CANCELLED' })
  const { readFileSync } = await import('node:fs')
  const { path, pid } = JSON.parse(readFileSync(ready, 'utf8'))
  assert.ok(!existsSync(path))
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})
