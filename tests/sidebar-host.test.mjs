import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const hostEntry = process.env.CLOAK_TEST_HOST_ENTRY ?? 'dsh/host.js'
const owner = { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal }
const spec = { name: 'FAKE_TOKEN', kind: 'env' }
const input = { description: 'Synthetic request', secrets: [spec], command: 'printf ok; printf %s "$FAKE_TOKEN" >&2' }
const token = 'fictional-example-value'

function context() {
  const cleanups = new Set()
  return {
    effect(setup) {
      const cleanup = setup()
      cleanups.add(cleanup)
      return () => { if (cleanups.delete(cleanup)) return cleanup() }
    },
    async dispose() {
      for (const cleanup of [...cleanups].reverse()) if (cleanups.delete(cleanup)) await cleanup()
    },
  }
}

async function fixture(t) {
  assert.ok(existsSync(hostEntry), 'native DSH tool plugin is missing')
  const { apply, inject } = await import(pathToFileURL(hostEntry))
  const tools = new Map(), agents = new Map()
  let handler
  const ctx = {
    ...context(),
    tools: { register(definition) { return ctx.effect(() => {
      assert.equal(tools.has(definition.name), false)
      tools.set(definition.name, definition)
      return () => tools.delete(definition.name)
    }) } },
    agents, webServer: {},
    workingDirectory: { get: () => process.cwd(), host: session => session.host },
    sandboxPolicy: { resolve: ({ session }) => ({ mode: session.mode }) },
    connection: { rpc: { handle(channel, rpc) { return ctx.effect(() => {
      assert.equal(channel, '/dsh-cloak')
      handler = rpc
      return () => { handler = undefined }
    }) } } },
  }
  for (const name of inject) assert.ok(name in ctx, name)
  await apply(ctx)
  t.after(() => ctx.dispose())
  function agent(id) {
    const current = { id, session: { id, mode: 'danger-full-access' }, ctx: context() }
    agents.set(id, current)
    return current
  }
  const call = (agent, name = 'cloak_run', args = input, signal = new AbortController().signal) =>
    tools.get(name).execute(args, { agent, callId: 'synthetic-call', signal })
  const rpc = (endpoint, data, peer = owner, signal = new AbortController().signal) => handler(endpoint, data, signal, peer)
  const pending = async (sessionId, params) => (await rpc('pending', { sessionId, ...params })).value
  const respond = async ({ sessionId, requestId }, values = { FAKE_TOKEN: token }, reuse = false) =>
    (await rpc('submit', { sessionId, requestId, values, reuse })).value
  return { ctx, tools, agent, call, rpc, pending, respond }
}

test('strict DSH calls with an empty script_path reach the panel and return only the length verdict', async t => {
  const { agent, call, pending, respond } = await fixture(t)
  const a = agent('strict-command')
  const args = Object.freeze({
    command: "if [[ ! -v TEST_PASSWORD ]]; then exit 2; fi; if (( ${#TEST_PASSWORD} >= 8 )); then printf '%s\\n' '合格'; else printf '%s\\n' '不合格'; fi",
    cwd: '.', description: '检查 TEST_PASSWORD 是否至少有 8 个字符，仅输出是否合格', script_path: '',
    secrets: [{ kind: 'env', name: 'TEST_PASSWORD' }], timeoutMs: 120000,
  })
  for (const [value, verdict] of [['demo-123', '合格'], ['demo-12', '不合格']]) {
    const work = call(a, 'cloak_run', args)
    const prompt = await pending(a.id)
    if (!prompt) await work // Surface the original Host error if validation rejected the call.
    assert.ok(prompt?.requestId)
    assert.equal(prompt.command, args.command)
    assert.equal(prompt.description, args.description)
    assert.equal(prompt.cwd, process.cwd())
    assert.equal(Object.hasOwn(prompt, 'script_path'), false)
    assert.deepEqual(prompt.missing, args.secrets)
    assert.deepEqual(await respond(prompt, { TEST_PASSWORD: value }), { ok: true })
    assert.deepEqual(await work, { exit_code: 0, stdout: verdict + '\n', stderr: '' })
    assert.equal(await pending(a.id), null)
    assert.deepEqual(await call(a, 'cloak_list', {}), [])
  }
})

test('empty command and cwd select the script and the actual session directory without mutating the arguments', async t => {
  const { ctx, agent, call, pending, rpc } = await fixture(t)
  const a = agent('strict-script')
  const root = resolve('tests')
  ctx.workingDirectory.get = () => root
  const args = Object.freeze({ ...input, command: '', script_path: 'example script.sh', cwd: '' })
  const work = call(a, 'cloak_run', args)
  const prompt = await pending(a.id)
  if (!prompt) await work
  assert.ok(prompt?.requestId)
  assert.equal(prompt.cwd, root)
  assert.equal(prompt.script_path, args.script_path)
  assert.equal(Object.hasOwn(prompt, 'command'), false)
  const cancelled = assert.rejects(work, { message: 'CANCELLED' })
  await rpc('cancel', { sessionId: a.id, requestId: prompt.requestId })
  await cancelled
})

test('only exact empty optional strings are omitted and strict input validation still runs before any prompt', async t => {
  const { agent, call, pending } = await fixture(t)
  const a = agent('strict-rejections')
  for (const invalid of [
    { command: '', script_path: '' }, { command: '' }, { script_path: 'both.sh' }, { script_path: ' ' },
    { command: '\t', script_path: 'example.sh' }, { cwd: '\n' }, { description: '' }, { unknown: '' },
    { timeoutMs: '' }, { timeoutMs: 0 }, { secrets: [spec, { name: 'fake_token' }] }, { secrets: [{ ...spec, kind: '' }] },
    ...[null, false, 0, [], {}].flatMap(value => [{ command: value, script_path: 'example.sh' }, { script_path: value }, { cwd: value }]),
  ]) {
    const controller = new AbortController()
    const rejected = assert.rejects(call(a, 'cloak_run', { ...input, ...invalid }, controller.signal), { message: 'INVALID_INPUT' })
    const prompt = await pending(a.id)
    if (prompt) controller.abort()
    await rejected
    assert.equal(prompt, null)
  }
})

test('tool instructions explain paired fields, empty cwd and avoiding unchanged retries', async t => {
  const { tools } = await fixture(t)
  const { description, parameters: { properties } } = tools.get('cloak_run')
  assert.match(properties.command.description, /script_path/)
  assert.match(properties.script_path.description, /command/)
  assert.match(properties.cwd.description, /empty/i)
  assert.match(description, /retry.*unchanged/i)
})

test('native tools accept only metadata, use session cwd and redact canonical and rendered output', async t => {
  const { tools, agent, call, pending, respond } = await fixture(t)
  assert.deepEqual([...tools.keys()].sort(), ['cloak_clear', 'cloak_list', 'cloak_run'])
  const run = tools.get('cloak_run')
  assert.deepEqual(Object.keys(run.parameters.properties).sort(), ['command', 'cwd', 'description', 'script_path', 'secrets', 'timeoutMs'])
  assert.deepEqual(Object.keys(run.parameters.properties.secrets.items.properties).sort(), ['kind', 'name'])
  const a = agent('session-a')
  const wait = pending(a.id, { after: null, waitMs: 10000 })
  const work = call(a)
  const prompt = await wait
  assert.equal(prompt.cwd, process.cwd())
  assert.equal(prompt.sessionId, a.id)
  assert.deepEqual(prompt.missing, [spec])
  assert.equal(prompt.byteBudget, 262144)
  assert.deepEqual(prompt.reused, [])
  assert.ok(prompt.requestId)
  assert.equal(prompt.expiresAt, null)
  const closed = pending(a.id, { after: prompt.requestId, waitMs: 10000 })
  assert.deepEqual(await respond(prompt, undefined, '15m'), { ok: true })
  assert.equal(await closed, null)
  const result = await work
  assert.deepEqual(result, { exit_code: 0, stdout: 'ok', stderr: '[REDACTED:FAKE_TOKEN]' })
  assert.deepEqual(JSON.parse(run.output.render(input, result)[0].text), result)
  assert.deepEqual(await call(a, 'cloak_list', {}), [spec])
  assert.deepEqual(await call(a), result)
  assert.deepEqual(await call(a, 'cloak_clear', { name: spec.name }), { cleared: 1 })
  assert.deepEqual(await call(a, 'cloak_list', {}), [])
})

test('waiting snapshots wake for background prompts and expose only independent sidebar keys', async t => {
  const { agent, call, pending, respond, rpc } = await fixture(t)
  const a = agent('a'), b = agent('b')
  const watch = async (after = null) => {
    const result = await rpc('waiting', { after, waitMs: 1000 })
    assert.equal(result.ok, true)
    return result.value
  }
  const empty = await watch()
  assert.deepEqual(empty.sessions, [])
  const opening = watch(empty.revision)
  const first = call(a)
  const one = await opening
  assert.notEqual(one.revision, empty.revision)
  const prompt = await pending(a.id)
  const key = one.sessions[0].key
  assert.ok(key && key !== prompt.requestId)
  assert.deepEqual(one, { revision: one.revision, sessions: [{ sessionId: 'a', key }] })
  const second = assert.rejects(call(b), { message: 'CANCELLED' })
  const both = await watch(one.revision)
  assert.deepEqual(both.sessions.map(s => s.sessionId), ['a', 'b'])
  assert.deepEqual(both.sessions[0], one.sessions[0])
  assert.notEqual(both.sessions[1].key, key)
  assert.equal((await respond(prompt, {})).error, 'INVALID_CREDENTIAL')
  assert.deepEqual(await watch(), both)
  const closing = watch(both.revision)
  await respond(prompt, undefined, true)
  const remaining = await closing
  assert.deepEqual(remaining.sessions, [both.sessions[1]])
  await first
  await call(a) // A cache hit must not briefly publish a pending interaction.
  assert.deepEqual(await watch(), remaining)
  const next = await pending('b')
  await rpc('cancel', { sessionId: 'b', requestId: next.requestId })
  await second
  assert.deepEqual((await watch(remaining.revision)).sessions, [])
  const another = assert.rejects(call(b), { message: 'CANCELLED' })
  assert.notEqual((await watch()).sessions[0].key, both.sessions[1].key)
  await b.ctx.dispose()
  await another
  assert.deepEqual((await watch()).sessions, [])
})

test('waiting snapshots reject non-owners and malformed requests and release disconnected watchers', async t => {
  const { ctx, agent, call, rpc } = await fixture(t)
  for (const peer of [null, { ...owner, principal: { kind: 'guest' } }, { ...owner, interactions: 'none' }]) {
    assert.equal((await rpc('waiting', {}, peer)).error.code, 'FORBIDDEN')
  }
  for (const data of [{ sessionId: 'a' }, { after: [] }, { waitMs: 10001 }, { waitMs: -1 }, { values: token }]) {
    assert.equal((await rpc('waiting', data)).error.code, 'INVALID_INPUT')
  }
  const controller = new AbortController()
  const work = assert.rejects(call(agent('a'), 'cloak_run', input, controller.signal), { message: 'CANCELLED' })
  const snapshot = await rpc('waiting', {})
  assert.equal(snapshot.ok, true)
  const follow = { after: snapshot.value.revision, waitMs: 10000 }
  const peer = new AbortController()
  const closed = rpc('waiting', follow, { ...owner, signal: peer.signal })
  const active = rpc('waiting', follow)
  peer.abort()
  assert.equal((await closed).value, null)
  assert.deepEqual(await rpc('waiting', {}), snapshot)
  controller.abort()
  await work
  const afterAbort = (await active).value
  assert.deepEqual(afterAbort.sessions, [])
  const idle = rpc('waiting', { ...follow, after: afterAbort.revision })
  await ctx.dispose()
  assert.equal((await idle).value, null)
})

test('simultaneous sessions reject foreign IDs, invalid submissions, duplicate answers and stale requests', async t => {
  const { agent, call, pending, respond, rpc } = await fixture(t)
  const a = agent('a'), b = agent('b')
  const workA = call(a), workB = call(b)
  const first = await pending(a.id), second = await pending(b.id)
  assert.notEqual(first.requestId, second.requestId)
  assert.equal((await respond({ ...first, sessionId: b.id })).error, 'STALE_REQUEST')
  for (const values of [{}, { FAKE_TOKEN: 'bad\nvalue' }, { FAKE_TOKEN: token, EXTRA: token }, { FAKE_TOKEN: '文'.repeat(22000) }]) {
    assert.deepEqual(await respond(first, values), { ok: false, error: 'INVALID_CREDENTIAL' })
  }
  assert.equal((await respond(first, undefined, 'forever')).error, 'INVALID_CREDENTIAL')
  assert.deepEqual(await pending(a.id), first)
  assert.deepEqual(await respond(first, undefined, true), { ok: true })
  assert.equal((await respond(first)).error, 'STALE_REQUEST')
  assert.deepEqual(await call(b, 'cloak_list', {}), [])
  const cancelled = assert.rejects(workB, { message: 'CANCELLED' })
  assert.deepEqual((await rpc('cancel', { sessionId: 'b', requestId: second.requestId })).value, { ok: true })
  await cancelled
  assert.equal((await workA).exit_code, 0)
  assert.deepEqual(await call(a, 'cloak_list', {}), [spec])
  assert.equal((await respond(second)).error, 'STALE_REQUEST')
})

test('only live answering owners can read or finish a request, and arbitrary input never appears in errors', async t => {
  const { agent, call, pending, respond, rpc } = await fixture(t)
  const a = agent('a')
  const work = call(a)
  const { sessionId, requestId } = await pending('a')
  for (const peer of [null, { ...owner, principal: { kind: 'guest' } }, { ...owner, interactions: 'none' }, { ...owner, signal: AbortSignal.abort() }]) {
    for (const action of ['pending', 'submit', 'cancel']) {
      const result = await rpc(action, { sessionId, requestId, values: { FAKE_TOKEN: token }, reuse: false }, peer)
      assert.equal(result.ok, false)
      assert.equal(result.error.code, 'FORBIDDEN')
      assert.ok(!JSON.stringify(result).includes(token))
    }
  }
  assert.equal((await rpc('submit', { sessionId, requestId, values: { FAKE_TOKEN: token }, reuse: false }, owner, AbortSignal.abort())).ok, false)
  assert.equal((await rpc('cancel', { sessionId, requestId, values: token })).value.ok, false)
  assert.equal((await pending('a')).requestId, requestId)
  assert.deepEqual(await respond({ sessionId, requestId }), { ok: true })
  assert.equal((await work).exit_code, 0)
})

test('denied, remote and malformed runs cannot open prompts or launch a local shell', async t => {
  const { agent, call, pending, respond } = await fixture(t)
  const a = agent('a')
  for (const mode of [undefined, 'read-only', 'workspace-write']) {
    a.session.mode = mode
    await assert.rejects(call(a), { message: 'SANDBOX_DENIED' })
  }
  a.session.mode = 'danger-full-access'
  a.session.host = { id: 'remote' }
  await assert.rejects(call(a), { message: 'HOST_UNSUPPORTED' })
  delete a.session.host
  for (const [name, args] of [['cloak_run', { ...input, values: token }], ['cloak_list', { other: token }], ['cloak_clear', { name: '' }]]) {
    await assert.rejects(call(a, name, args), { message: 'INVALID_INPUT' })
  }
  assert.equal(await pending('a'), null)
  const work = call(a)
  const details = await pending('a')
  a.session.mode = 'read-only'
  assert.equal((await respond(details)).ok, false)
  await assert.rejects(work, { message: 'CANCELLED' })
})

test('the same prompt can be submitted after an hour of waiting for input', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_777_000_000_000 })
  const { agent, call, pending, respond } = await fixture(t)
  const a = agent('long-wait')
  const work = call(a).catch(error => error.message)
  const prompt = await pending(a.id)
  t.mock.timers.tick(3_600_000)
  assert.deepEqual(await pending(a.id), prompt)
  assert.deepEqual(await respond(prompt), { ok: true })
  assert.equal((await work).exit_code, 0)
  assert.equal(await pending(a.id), null)
})

test('a mixed prompt stays open only while its reused credential is valid', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_777_000_000_000 })
  const { agent, call, pending, respond, rpc } = await fixture(t)
  const a = agent('timed-reuse')
  const first = call(a)
  await respond(await pending(a.id), undefined, '15m')
  await first
  const work = call(a, 'cloak_run', { ...input, secrets: [spec, { name: 'EXTRA' }] }).catch(error => error.message)
  const prompt = await pending(a.id)
  assert.equal(prompt.expiresAt, prompt.reusedUntil[spec.name])
  t.mock.timers.tick(900_000 - 1)
  assert.deepEqual(await pending(a.id), prompt)
  assert.equal((await rpc('waiting', {})).value.sessions.length, 1)
  t.mock.timers.tick(1)
  assert.equal(await work, 'CANCELLED')
  assert.deepEqual((await rpc('waiting', {})).value.sessions, [])
  assert.equal((await respond(prompt, { EXTRA: 'demo' })).error, 'STALE_REQUEST')
})

test('tool abort, session disposal and plugin unload drain waiters without retaining values', async t => {
  const { ctx, agent, call, pending, respond, tools } = await fixture(t)
  const a = agent('a')
  const controller = new AbortController()
  const aborted = assert.rejects(call(a, 'cloak_run', input, controller.signal), { message: 'CANCELLED' })
  const first = await pending('a')
  controller.abort(Error(token))
  await aborted
  assert.equal((await respond(first)).error, 'STALE_REQUEST')
  assert.equal(await pending('a'), null)
  const cancelled = assert.rejects(call(a), { message: 'CANCELLED' })
  await a.ctx.dispose()
  await cancelled
  const resumed = agent('a')
  assert.deepEqual(await call(resumed, 'cloak_list', {}), [])
  const work = assert.rejects(call(resumed), { message: 'CANCELLED' })
  const poll = pending('b', { after: null, waitMs: 10000 })
  await ctx.dispose()
  await work
  assert.equal(await poll, null)
  assert.equal(tools.size, 0)
})

test('disconnecting one sidebar does not cancel another, re-expose cached data or affect other sessions', async t => {
  const { agent, call, pending, respond, rpc } = await fixture(t)
  const a = agent('a')
  const b = agent('b')
  const disconnected = new AbortController()
  const old = rpc('pending', { sessionId: a.id, after: null, waitMs: 10000 }, owner, disconnected.signal)
  const live = pending(a.id, { after: null, waitMs: 10000 })
  disconnected.abort()
  assert.equal((await old).value, null)
  const work = call(a)
  const prompt = await live
  assert.deepEqual(await respond(prompt, undefined, '1h'), { ok: true })
  await work
  const merged = call(a, 'cloak_run', { ...input, secrets: [spec, { name: 'FAKE_FILE', kind: 'file' }] })
  const next = await pending(a.id)
  assert.notEqual(next.requestId, prompt.requestId)
  assert.ok(!JSON.stringify(next).includes(token))
  assert.deepEqual(next.missing, [{ name: 'FAKE_FILE', kind: 'file' }])
  assert.deepEqual(next.reused, [spec.name])
  assert.ok(next.reusedUntil[spec.name] > Date.now())
  assert.equal(next.byteBudget, 262144 - Buffer.byteLength(token))
  assert.deepEqual(await call(b, 'cloak_clear', {}), { cleared: 0 })
  assert.deepEqual(await pending(a.id), next)
  const aborted = assert.rejects(merged, { message: 'CANCELLED' })
  assert.deepEqual(await call(a, 'cloak_clear', {}), { cleared: 1 })
  await aborted
  assert.equal((await respond(next, { FAKE_FILE: 'test-key' })).error, 'STALE_REQUEST')
})

test('a resumed session cannot use credentials or request IDs from an earlier agent instance', async t => {
  const { agent, call, pending, respond } = await fixture(t)
  const first = agent('same-id')
  const work = call(first)
  const details = await pending(first.id)
  await respond(details, undefined, true)
  await work
  assert.deepEqual(await call(first, 'cloak_list', {}), [spec])
  await first.ctx.dispose()
  const current = agent(first.id)
  assert.deepEqual(await call(current, 'cloak_list', {}), [])
  await assert.rejects(call(first), { message: 'CANCELLED' })
  const second = call(current)
  const prompt = await pending(current.id)
  assert.equal((await respond(details)).error, 'STALE_REQUEST')
  assert.deepEqual(await respond(prompt), { ok: true })
  await second
})
