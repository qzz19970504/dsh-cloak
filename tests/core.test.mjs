import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const tests = dirname(fileURLToPath(import.meta.url))
const env = { name: 'SAMPLE_TOKEN', kind: 'env' }
const file = { name: 'SAMPLE_KEY', kind: 'file' }
const token = `fake-$&.$(test) '你好' % 12345`
const key = '-----BEGIN FAKE KEY-----\r\nnot-a-real-key-0987\r\n-----END FAKE KEY-----'
const base = { description: '本机虚构凭证测试', secrets: [env], command: 'printf ok' }
const values = [token, key]
const once = async () => ({ values, reuse: false })
async function server(prompt = once) {
  assert.ok(existsSync('dist/cloak.js'), 'build the Cloak runtime')
  const { Cloak } = await import('../dist/cloak.js')
  return new Cloak(prompt)
}

test('env: literal characters survive, stdout and stderr redact plain and Base64', async () => {
  const cloak = await server(async ({ missing }) => {
    assert.deepEqual(missing, [env])
    return { values: [token], reuse: false }
  })
  const result = await cloak.run({ ...base, secrets: [{name: env.name}], command: `printf '%s' "$SAMPLE_TOKEN"; printf '%s' "$SAMPLE_TOKEN" | base64 >&2; exit 7` })
  assert.deepEqual(result, { exit_code: 7, stdout: '[REDACTED:SAMPLE_TOKEN]', stderr: '[REDACTED:SAMPLE_TOKEN]\n' })
  assert.deepEqual(cloak.list(), [])
})

test('reuse only requested envs, merge missing inputs, clear one or all', async () => {
  const batches = []
  const cloak = await server(async ({ missing }) => {
    batches.push(missing.map(x => x.name))
    return { values: missing.map(x => 'test-value-' + x.name), reuse: true }
  })
  await cloak.run(base)
  const extra = { name: 'CLOAK_SAMPLE_OTHER', kind: 'env' }
  await cloak.run({ ...base, secrets: [env, extra] })
  const res = await cloak.run({ ...base, secrets: [extra], command: 'test -z "${SAMPLE_TOKEN+x}" && printf %s "$CLOAK_SAMPLE_OTHER"' })
  assert.deepEqual(res, { exit_code: 0, stdout: '[REDACTED:CLOAK_SAMPLE_OTHER]', stderr: '' })
  assert.deepEqual(batches, [[env.name], [extra.name]])
  assert.deepEqual(cloak.list(), [env, extra])
  assert.equal(cloak.clear(env.name), 1)
  assert.deepEqual(cloak.list(), [extra])
  assert.equal(cloak.clear(), 1)
  assert.deepEqual(cloak.list(), [])
})

test('file: normalized bytes, read-only Windows ACL or POSIX 0600, cleanup on failure', async () => {
  const cloak = await server()
  const result = await cloak.run({ description: base.description, secrets: [env, file], cwd: tests, script_path: 'inspect-key.sh' })
  assert.equal(result.exit_code, 23, JSON.stringify(result))
  const [info, ...output] = result.stdout.split('\n')
  const { path, restricted, normalized } = JSON.parse(info)
  assert.equal(normalized, true)
  assert.equal(restricted, true)
  assert.equal(existsSync(path), false)
  assert.equal(existsSync(dirname(path)), false)
  assert.equal(output.join('\n'), '[REDACTED:SAMPLE_KEY]')
  assert.equal(result.stderr, '[REDACTED:SAMPLE_KEY]|[REDACTED:SAMPLE_TOKEN]')
  assert.deepEqual(cloak.list(), [])
})

test('private files are removed even when preparation callback throws', async () => {
  assert.ok(existsSync('dist/files.js'), 'build the scoped file helper')
  const { withFiles } = await import('../dist/files.js')
  let path
  await assert.rejects(withFiles([{...file, value: key}], async paths => {
    path = paths[file.name]
    assert.equal(readFileSync(path, 'utf8'), key.replaceAll('\r\n', '\n') + '\n')
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600)
    else assert.match(execFileSync('icacls.exe', [path], { encoding: 'utf8' }), /:\(R\)/)
    throw Error('synthetic failure')
  }), /synthetic failure/)
  assert.ok(path && !existsSync(dirname(path)))
})

test('both streams truncate on a UTF-8 boundary after redacting across chunks and cap', async () => {
  const cloak = await server(async () => ({ values: ['ABC987654321XYZ'], reuse: true }))
  const result = await cloak.run({ ...base, command: `node -e 'for(const s of [process.stdout,process.stderr]) {s.write("ABC987");s.write("654321XYZ原文"+"你".repeat(5450)+"ABC987654321XYZ"+"x".repeat(1000000))}'` })
  assert.equal(result.exit_code, 0)
  for (const text of [result.stdout, result.stderr]) {
    assert.ok(Buffer.byteLength(text) <= 16384)
    assert.match(text, /^\[REDACTED:SAMPLE_TOKEN\]原文你+\n\[TRUNCATED\]$/)
    assert.doesNotMatch(text, /ABC|XYZ|\uFFFD/)
  }
})

test('no launch on cancellation, invalid arguments or cached kind mismatch', async () => {
  let calls = 0
  const cloak = await server(async () => { calls++; return null })
  for (const input of [{...base, command: undefined}, {...base, script_path: 'a'}, {...base, secrets: [env, env]}, {...base, secrets: [{ name: 'BASH_ENV' }]}, {...base, secrets: [{name: 'has spaces'}]}]) {
    await assert.rejects(cloak.run(input), /INVALID_INPUT/)
  }
  assert.equal(calls, 0)
  await assert.rejects(cloak.run(base), /CANCELLED/)
  assert.deepEqual(cloak.list(), [])
  const other = await server(async () => ({values: [token], reuse: true}))
  await other.run(base)
  await assert.rejects(other.run({...base, secrets: [{...env, kind: 'file'}]}), /KIND_MISMATCH/)
})

test('timeout terminates a child and removes its temporary key', { timeout: 10000 }, async () => {
  const cloak = await server()
  const result = await cloak.run({ ...base, secrets: [env, file], command: `printf %s "$SAMPLE_KEY"; sleep 20`, timeoutMs: 1200 })
  assert.equal(result.exit_code, 124)
  assert.match(result.stderr, /TIMEOUT/)
  assert.ok(result.stdout.includes('cloak-') && !existsSync(result.stdout))
})
