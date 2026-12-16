import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspect } from 'node:util'
import { Cloak } from '../dist/cloak.js'

const start = 1_770_000_000_000
const quarterHour = 900_000
const token = { name: 'TTL_TOKEN', kind: 'env' }
const extra = { name: 'TTL_EXTRA', kind: 'env' }
const other = { name: 'TTL_OTHER', kind: 'env' }
const input = { description: 'Synthetic TTL test', command: 'printf %s "$TTL_TOKEN"', secrets: [token] }
const answer = (reuse, values = ['fictional-token']) => ({ values, reuse })

for (const [scope, duration] of [['15m', quarterHour], ['1h', 3_600_000]]) {
  test(`${scope} expires automatically at the original deadline, even after a cache hit`, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
    let prompts = 0
    const cloak = new Cloak(async () => answer(++prompts === 1 ? scope : false))
    const result = { exit_code: 0, stdout: '[REDACTED:TTL_TOKEN]', stderr: '' }
    assert.deepEqual(await cloak.run(input), result)
    t.mock.timers.tick(duration - 1)
    assert.deepEqual(await cloak.run(input), result)
    assert.equal(prompts, 1)
    assert.deepEqual(cloak.list(), [token])
    t.mock.timers.tick(1)
    // Moving the clock back before reading distinguishes eviction from lazy filtering.
    t.mock.timers.setTime(start)
    assert.deepEqual(cloak.list(), [])
    assert.deepEqual(await cloak.run(input), result)
    assert.equal(prompts, 2)
    assert.deepEqual(cloak.list(), [])
  })
}

test('only the requested reused values count toward the UTF-8 budget and none are exposed', async () => {
  const values = ['虚构的令牌', 'synthetic-unrelated']
  const requests = []
  const cloak = new Cloak(async request => {
    requests.push(request)
    return requests.length === 1 ? answer(true, values) : answer(false)
  })
  await cloak.run({ ...input, secrets: [token, other] })
  await cloak.run({ ...input, secrets: [extra, token] })
  assert.equal(requests[0].byteBudget, 256 * 1024)
  assert.equal(requests[1].byteBudget, 256 * 1024 - Buffer.byteLength(values[0]))
  assert.deepEqual(requests[1].missing, [extra])
  assert.deepEqual(requests[1].reusedUntil ?? {}, {})
  assert.deepEqual(cloak.list(), [token, other])
  for (const value of values) {
    assert.ok(!JSON.stringify(requests).includes(value))
    assert.ok(!inspect(cloak).includes(value))
  }
})

test('a depleted byte budget rejects before opening a form that cannot be submitted', async () => {
  const files = Array.from({ length: 4 }, (_, i) => ({ name: `FIXTURE_FILE_${i}`, kind: 'file' }))
  let prompts = 0
  const cloak = new Cloak(async () => ++prompts === 1 ? answer(true, files.map(() => 'x'.repeat(65536))) : null)
  assert.equal((await cloak.run({ ...input, secrets: files, command: 'true' })).exit_code, 0)
  await assert.rejects(cloak.run({ ...input, secrets: [...files, token] }), { message: 'INVALID_CREDENTIAL' })
  assert.equal(prompts, 1)
  assert.deepEqual(cloak.list(), files)
})

test('a mixed batch keeps separate absolute deadlines and omits unrequested names', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  const requests = []
  const scopes = ['15m', '1h', false]
  const cloak = new Cloak(async request => {
    requests.push(request)
    return answer(scopes.shift(), request.missing.map(({ name }) => 'synthetic-' + name))
  })
  await cloak.run({ ...input, secrets: [token, other] })
  t.mock.timers.tick(20_000)
  await cloak.run({ ...input, secrets: [token, extra] })
  await cloak.run({ ...input, secrets: [token, extra, { name: 'ONCE' }] })
  assert.deepEqual(requests[2].reusedUntil, { TTL_TOKEN: start + quarterHour, TTL_EXTRA: start + 20_000 + 3_600_000 })
  assert.deepEqual(requests[2].missing, [{ name: 'ONCE', kind: 'env' }])
  t.mock.timers.tick(quarterHour - 20_000)
  assert.deepEqual(cloak.list(), [extra])
  assert.equal(cloak.clear(), 1)
})

for (const event of ['expiry', 'clear', 'clear all', 'late timer']) {
  test(`${event} while awaiting new values cancels before execution or caching`, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
    const pending = Promise.withResolvers()
    let form
    const cloak = new Cloak(async request => {
      if (request.missing[0].name === token.name) return answer(event.startsWith('clear') ? true : '15m')
      form = request
      return pending.promise
    })
    await cloak.run(input)
    const result = cloak.run({ ...input, secrets: [token, extra] })
    if (event === 'expiry') t.mock.timers.tick(quarterHour)
    if (event === 'late timer') t.mock.timers.setTime(start + quarterHour)
    if (event === 'clear') assert.equal(cloak.clear(token.name), 1)
    if (event === 'clear all') assert.equal(cloak.clear(), 1)
    const closed = form.signal.aborted
    pending.resolve(answer(true))
    await assert.rejects(result, { message: 'CANCELLED' })
    if (event !== 'late timer') assert.equal(closed, true)
    assert.deepEqual(cloak.list(), [])
  })
}

test('expired entries are absent even before timer callbacks run', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  let calls = 0
  const cloak = new Cloak(async () => ++calls === 1 ? answer('15m', ['dummy-a', 'dummy-b', 'dummy-c']) : null)
  await cloak.run({ ...input, secrets: [token, extra, other] })
  t.mock.timers.setTime(start + quarterHour)
  await assert.rejects(cloak.run({ ...input, secrets: [{ ...token, kind: 'file' }] }), { message: 'CANCELLED' })
  assert.equal(calls, 2)
  assert.equal(cloak.clear(extra.name), 0)
  assert.deepEqual(cloak.list(), [])
})

test('clearing an earlier grant cannot expire its replacement', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  let calls = 0
  const cloak = new Cloak(async () => answer(++calls === 1 ? '15m' : true))
  await cloak.run(input)
  assert.equal(cloak.clear(token.name), 1)
  await cloak.run(input)
  t.mock.timers.tick(3_600_000)
  assert.deepEqual(cloak.list(), [token])
  assert.equal(cloak.clear(), 1)
})

test('only the four explicit reuse scopes are accepted', async () => {
  for (const scope of [undefined, null, 1, 'true', 'process', '30m', ['15m']]) {
    const cloak = new Cloak(async () => answer(scope))
    await assert.rejects(cloak.run(input), { message: 'INVALID_CREDENTIAL' })
    assert.deepEqual(cloak.list(), [])
  }
})
