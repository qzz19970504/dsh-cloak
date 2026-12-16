import assert from 'node:assert/strict'
import { test } from 'node:test'
import { request } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ChildProcess, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { Script } from 'node:vm'

const build = resolve(process.env.CLOAK_FORM_BUILD ?? 'dist', 'prompt.js')
const env = { name: 'DEMO_ENV', kind: 'env' }
const file = { name: 'DEMO_FILE', kind: 'file' }
const cached = { name: 'DEMO_REUSED', kind: 'env' }
const input = {
  command: 'echo "<img src=x onerror=alert(1)>"', description: '虚构任务 </script><script>',
  cwd: process.cwd(), secrets: [cached, env, file],
}
const submission = { values: { DEMO_FILE: 'fake line 1\r\nline 2\n', DEMO_ENV: ' 假值 $& + <> ' }, reuse: false }

async function load() {
  assert.ok(existsSync(build), 'build the one-shot prompt module')
  return (await import(pathToFileURL(build).href)).requestSecrets
}

async function start(t, options = {}) {
  const requestSecrets = await load()
  const controller = new AbortController()
  const opened = Promise.withResolvers()
  const result = requestSecrets({
    input: options.input ?? input, missing: [env, file], signal: controller.signal,
    byteBudget: options.byteBudget, reusedUntil: options.reusedUntil,
  }, async url => {
    opened.resolve(new URL(url))
    await options.open?.()
  }, options.timeoutMs ?? 5000)
  result.catch(opened.reject)
  t.after(() => controller.abort())
  return { url: await opened.promise, result, controller }
}

function send(url, path, body = {}, overrides = {}, method = 'POST') {
  const headers = { Origin: url.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + url.hash.slice(1), ...overrides }
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, url), { method, headers, agent: false }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }))
      res.on('error', reject)
    })
    req.on('error', reject)
    if (method === 'POST') req.write(typeof body === 'string' ? body : JSON.stringify(body))
    req.end()
  })
}

async function closed(url) {
  await assert.rejects(send(url, '/details'), { code: 'ECONNREFUSED' })
}

test('standalone stdio opens the default browser once without launching an app worker', async t => {
  const requestSecrets = await load()
  const programs = []
  t.mock.method(ChildProcess.prototype, 'spawn', spec => {
    programs.push(spec.file.split(/[\\/]/).at(-1))
    throw Error('no actual browser')
  })
  await assert.rejects(requestSecrets({ input, missing: [env, file], signal: new AbortController().signal }), { message: 'BROWSER_OPEN_FAILED' })
  assert.deepEqual(programs, [process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'])
})

async function previewFixture(t, flags, values) {
  const preview = spawn(process.execPath, ['tests/preview.mjs', ...flags], { stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { if (preview.exitCode === null) preview.kill() })
  const exited = once(preview, 'close')
  const lines = createInterface({ input: preview.stdout })[Symbol.asyncIterator]()
  const first = await lines.next()
  assert.equal(first.done, false, 'preview must open a prompt from the selected build')
  const url = new URL(first.value)
  const details = JSON.parse((await send(url, '/details')).text)
  assert.deepEqual(details.missing.map(item => item.name), Object.keys(values))
  assert.equal((await send(url, '/submit', { values, reuse: false })).status, 200)
  assert.deepEqual(JSON.parse((await lines.next()).value), { status: 'submitted', count: Object.keys(values).length })
  assert.equal((await lines.next()).done, true)
  assert.deepEqual(await exited, [0, null])
  return details
}

test('preview supports single-field and multiline requests without executing commands or printing values', { timeout: 10000 }, async t => {
  const single = await previewFixture(t, ['--single'], { DEMO_API_KEY: 'demo-123' })
  assert.deepEqual(single.reused, [])
  const multi = await previewFixture(t, [], { DEMO_TOKEN: 'fixture-token', DEMO_KEY: 'fixture-file\nsecond-line' })
  assert.ok(multi.reusedUntil.DEMO_USER > Date.now())
  const long = await previewFixture(t, ['--single', '--long'], { DEMO_API_KEY: 'demo-123' })
  assert.ok(long.command.length > 500)
})

test('terminal form shows four explicit durations with single-use selected by default', async t => {
  const { url } = await start(t)
  const html = await (await fetch(url.origin)).text()
  const choices = [...html.matchAll(/<input [^>]*name="scope"[^>]*value="([^"]+)"([^>]*)>/g)]
  assert.deepEqual(choices.map(m => m[1]), ['once', '15m', '1h', 'process'])
  assert.deepEqual(choices.filter(m => m[2].includes('checked')).map(m => m[1]), ['once'])
  for (const term of ['role="timer"', '15 分钟', '1 小时', 'byteBudget', 'reusedUntil', 'crispEdges']) {
    assert.ok(html.includes(term), term)
  }
})

test('duration input accepts only supported TTLs and booleans', async t => {
  for (const reuse of ['15m', '1h']) {
    const { url, result } = await start(t)
    for (const invalid of ['15', '15min', '90m', '1H', 'process', 900, null, ['15m']]) {
      assert.equal((await send(url, '/submit', { ...submission, reuse: invalid })).status, 400)
    }
    assert.equal((await send(url, '/submit', { ...submission, reuse })).status, 200)
    assert.equal((await result).reuse, reuse)
  }
})

test('reused credential metadata narrows the deadline without exposing unrelated names or values', async t => {
  const until = Date.now() + 3500
  const { url } = await start(t, {
    reusedUntil: { [cached.name]: until, [env.name]: 1, NEVER_REQUESTED: 2 },
    byteBudget: 128,
  })
  const details = JSON.parse((await send(url, '/details')).text)
  assert.equal(details.expiresAt, until)
  assert.equal(details.byteBudget, 128)
  assert.deepEqual(details.reusedUntil, { [cached.name]: until })
})

test('expired reusable inputs never open a window and invalidate a waiting form', async t => {
  const requestSecrets = await load()
  let opens = 0
  const answer = await requestSecrets({
    input, missing: [env, file], signal: new AbortController().signal,
    reusedUntil: { [cached.name]: Date.now() - 1 },
  }, async () => { opens++ })
  assert.equal(answer, null)
  assert.equal(opens, 0)
  const { url, result } = await start(t, { reusedUntil: { [cached.name]: Date.now() + 300 } })
  assert.equal(await result, null)
  await closed(url)
})

test('UTF-8 credential sizes are checked against the remaining budget, including zero', async t => {
  const body = { values: { DEMO_ENV: '假', DEMO_FILE: '值' }, reuse: false }
  const { url, result } = await start(t, { byteBudget: 6 })
  const tooLarge = await send(url, '/submit', { ...body, values: { ...body.values, DEMO_ENV: '假a' } })
  assert.equal(tooLarge.status, 400)
  assert.ok(!tooLarge.text.includes('假'))
  assert.equal((await send(url, '/submit', body)).status, 200)
  assert.deepEqual(await result, { values: ['假', '值'], reuse: false })
  const empty = await start(t, { byteBudget: 0 })
  assert.equal((await send(empty.url, '/submit', body)).status, 400)
  assert.equal((await send(empty.url, '/cancel')).status, 200)
  assert.equal(await empty.result, null)
})

test('GET / is a static, non-cacheable shell. Only authenticated POST reveals task details', async t => {
  const { url } = await start(t)
  assert.match(url.href, /^http:\/\/127\.0\.0\.1:\d+\/#[-_a-zA-Z0-9]{43}$/)
  const page = await fetch(url.origin)
  const html = await page.text()
  assert.equal(page.status, 200)
  assert.match(page.headers.get('cache-control'), /no-store/)
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  const csp = page.headers.get('content-security-policy')
  assert.match(csp, /frame-ancestors 'none'/)
  assert.match(csp, /form-action 'none'/)
  assert.doesNotMatch(csp, /unsafe-inline/)
  for (const secret of [url.hash.slice(1), input.description, input.command, env.name, file.name, cached.name]) assert.ok(!html.includes(secret))
  assert.match(html, /history\.replaceState/)
  assert.doesNotMatch(html, /innerHTML|document\.write|localStorage|sessionStorage|console\./)
  assert.match(html, /仅本次/)
  assert.match(html, /本次进程复用/)
  assert.match(html, /pagehide/)
  assert.match(html, /keepalive/)
  assert.match(html, /autocomplete="off"/)
  const [, nonce, script] = html.match(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/)
  assert.ok(csp.includes(`'nonce-${nonce}'`))
  new Script(script)
  const response = await send(url, '/details')
  assert.equal(response.status, 200)
  assert.match(response.headers['cache-control'], /no-store/)
  const { expiresAt, ...details } = JSON.parse(response.text)
  assert.ok(expiresAt > Date.now())
  assert.deepEqual(details, { command: input.command, description: input.description, cwd: input.cwd, missing: [env, file], reused: [cached.name] })
})

test('wrong Host, Origin, token, content type, route or method cannot read or consume the request', async t => {
  const { url, result } = await start(t)
  for (const [path, headers, method] of [
    ['/', { Host: 'untrusted.test' }, 'GET'], ['/details', { Authorization: '' }],
    ['/details', { Origin: 'http://example.invalid' }], ['/submit', { Host: 'localhost:' + url.port }],
    ['/submit', { 'Content-Type': 'text/plain' }], ['/submit', { Origin: 'null' }],
    ['/cancel', { Authorization: 'Bearer ' + 'x'.repeat(43) }], ['/details?', {}], ['/details', {}, 'GET'], ['/other', {}],
  ]) {
    const response = await send(url, path, submission, headers, method)
    assert.ok(response.status >= 400, path + ' ' + response.status)
    assert.equal(response.headers['access-control-allow-origin'], undefined)
    assert.ok(!response.text.includes(input.description))
    assert.ok(!response.text.includes(submission.values.DEMO_ENV))
  }
  const reply = await send(url, '/submit', submission)
  assert.equal(reply.status, 200)
  assert.deepEqual(JSON.parse(reply.text), { ok: true })
  assert.deepEqual(await result, { values: [submission.values.DEMO_ENV, submission.values.DEMO_FILE], reuse: false })
  await closed(url)
})

test('malformed, oversized and unexpected sets are rejected without discarding the prompt', async t => {
  const { url, result } = await start(t)
  for (const body of ['{', null, [], {}, { values: {}, reuse: false }, { ...submission, reuse: 'true' },
    { ...submission, extra: true }, { ...submission, values: { ...submission.values, DEMO_REUSED: 'wrong' } },
    ...['', 42, 'unexpected\0byte', 'one\ntwo', 'one\rtwo', '多'.repeat(22_000), '\ud800'].map(value => ({ ...submission, values: { ...submission.values, DEMO_ENV: value } })),
  ]) assert.equal((await send(url, '/submit', body)).status, 400)
  assert.equal((await send(url, '/submit', 'x'.repeat(2 * 1024 * 1024))).status, 413)
  assert.equal((await send(url, '/submit', { ...submission, reuse: true })).status, 200)
  assert.equal((await result).reuse, true)
})

test('script path, cancellation and closing an in-progress connection', async t => {
  const { command, ...rest } = input
  const { url, result } = await start(t, { input: { ...rest, script_path: 'demo.sh' } })
  const details = JSON.parse((await send(url, '/details')).text)
  assert.equal(details.script_path, 'demo.sh')
  assert.ok(!('command' in details))
  const socket = connect(Number(url.port), url.hostname)
  t.after(() => socket.destroy())
  await once(socket, 'connect')
  socket.write('POST /submit HTTP/1.1\r\n')
  const disconnected = once(socket, 'close', { signal: AbortSignal.timeout(1500) })
  assert.equal((await send(url, '/cancel', submission)).status, 400)
  assert.equal((await send(url, '/cancel')).status, 200)
  assert.equal(await result, null)
  await disconnected
  await closed(url)
})

test('only one of two concurrent submissions succeeds', async t => {
  const { url, result } = await start(t)
  const attempts = await Promise.allSettled([false, true].map(reuse => send(url, '/submit', { ...submission, reuse })))
  const winners = attempts.map(x => x.status === 'fulfilled' && x.value.status === 200)
  assert.equal(winners.filter(Boolean).length, 1)
  assert.equal((await result).reuse, winners[1])
  await closed(url)
})

test('aborts before and after listening never leak the waiting server', async t => {
  const requestSecrets = await load()
  let opens = 0
  assert.equal(await requestSecrets({ input, missing: [env], signal: AbortSignal.abort() }, async () => { opens++ }), null)
  assert.equal(opens, 0)
  const { url, result, controller } = await start(t)
  controller.abort()
  assert.equal(await result, null)
  await closed(url)
})

test('browser launch errors and expired prompts close with stable codes, even if the opener never settles', async t => {
  for (const [open, message, timeoutMs] of [
    [async () => { throw Error('fake-private-detail') }, 'BROWSER_OPEN_FAILED', 5000],
    [async () => new Promise(() => {}), 'PROMPT_TIMEOUT', 100],
  ]) {
    const { url, result } = await start(t, { open, timeoutMs })
    await assert.rejects(result, { message })
    await closed(url)
  }
})
