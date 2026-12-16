import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { build } from '../../dsh/build.mjs'

const names = ['cloak_run', 'cloak_list', 'cloak_clear']
const tools = names.map(name => ({ name, parameters: {} }))
const input = text => ({ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] })
const provider = new URL('./web-provider.mjs', import.meta.url)

async function step(messages, fields = {}) {
  assert.ok(existsSync(provider), 'add an offline native sidebar test adapter')
  const { webAdapter } = await import(provider)
  const chunks = await Array.fromAsync(webAdapter.stream({ tools, messages, ...fields }))
  return chunks.find(chunk => chunk.type === 'block-end').block
}

test('Web operator can trigger a real, fixed local command without forwarding prompt content', async () => {
  const request = input('cloak-test')
  const call = await step([request])
  assert.equal(call.name, 'cloak_run')
  assert.equal(call.type, 'tool-call')
  const args = JSON.parse(call.arguments)
  assert.equal(args.command, 'test -n "$DEMO_API_KEY" && printf OK')
  assert.deepEqual(args.secrets, [{ name: 'DEMO_API_KEY', kind: 'env' }])
  const reply = text => ({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', text }] })
  const history = [request, { role: 'assistant', content: [call] }]
  assert.equal((await step([...history, reply('{"exit_code":0,"stdout":"OK","stderr":""}')])).text, 'CLOAK_WEB_OK')
  assert.equal((await step([...history, reply('Error: CANCELLED')])).text, 'CLOAK_WEB_CANCELLED')
  assert.equal((await step([...history, reply('PRIVATE')])).text, 'CLOAK_WEB_FAILED')
  assert.equal((await step([...history, reply('PRIVATE'), request])).name, 'cloak_run')
})

test('strict Web calls fill optional strings with empty values and report invalid input once', async () => {
  const request = input('cloak-strict')
  const call = await step([request])
  assert.equal(call.name, 'cloak_run')
  const normal = JSON.parse((await step([input('cloak-test')])).arguments)
  assert.deepEqual(JSON.parse(call.arguments), { ...normal, script_path: '', cwd: '' })
  const failed = { role: 'tool', toolCallId: call.id, isError: true, content: [{ type: 'text', text: 'Error: INVALID_INPUT' }] }
  const next = await step([request, { role: 'assistant', content: [call] }, failed])
  assert.deepEqual(next, { type: 'text', text: 'CLOAK_WEB_INVALID_INPUT' })
})

test('the native multi-field check uses the example file path without printing values', async () => {
  const call = await step([input('cloak-multi')])
  const args = JSON.parse(call.arguments)
  assert.deepEqual(args.secrets, [{ name: 'DEMO_API_KEY', kind: 'env' }, { name: 'DEMO_CERT', kind: 'file' }])
  assert.equal(args.command, 'test -n "$DEMO_API_KEY" && test -r "$DEMO_CERT" && printf OK')
  for (const phrase of ['cloak-test', 'cloak-multi']) {
    const { description } = JSON.parse((await step([input(phrase)])).arguments)
    assert.ok(description.length <= 20)
    assert.match(description, /虚构/)
  }
})

test('only a fixed operator request can start a sidebar action', async () => {
  const request = input('cloak-test')
  for (const [message, fields] of [
    [input('cloak-test && echo PRIVATE')], [{ ...request, role: 'developer' }], [request, { tools: [] }], [request, { purpose: 'title' }],
  ]) {
    const block = await step([message], fields)
    assert.equal(block.type, 'text')
    assert.doesNotMatch(block.text, /PRIVATE/)
  }
  for (const [command, name] of [['cloak-multi', 'cloak_run'], ['cloak-list', 'cloak_list'], ['cloak-clear', 'cloak_clear']]) {
    assert.equal((await step([input(command)])).name, name)
  }
})

test('the non-executing preview offers only two fixed form shapes', async () => {
  const previewTools = [{ name: 'cloak_test_prompt' }]
  for (const [phrase, multi] of [['cloak-preview', false], ['cloak-preview-multi', true]]) {
    const request = input(phrase)
    const call = await step([request], { tools: previewTools })
    assert.equal(call.name, 'cloak_test_prompt')
    assert.deepEqual(JSON.parse(call.arguments), { multi })
    assert.equal((await step([request])).text, 'CLOAK_WEB_TOOL_UNAVAILABLE')
    assert.equal((await step([input(phrase + ' PRIVATE')], { tools: previewTools })).text, 'CLOAK_WEB_TEST_ONLY')
    for (const submitted of [true, false]) {
      const reply = { role: 'tool', toolCallId: call.id, content: [{ type: 'text', text: JSON.stringify({ submitted }) }] }
      const history = [request, { role: 'assistant', content: [call] }, reply]
      assert.equal((await step(history, { tools: previewTools })).text, submitted ? 'CLOAK_WEB_SUBMITTED' : 'CLOAK_WEB_CANCELLED')
    }
  }
})

async function launcher() {
  assert.ok(existsSync(new URL('./web.mjs', import.meta.url)), 'provide an isolated launcher')
  return import('./web.mjs')
}

test('only accept the Web startup line for the disposable loopback process', async () => {
  const { loginFrom } = await launcher()
  const url = 'http://127.0.0.1:38642/?token=demo-example'
  assert.equal(loginFrom('dsh web: ' + url), url)
  for (const line of [url, 'dsh web: http://remote/?token=demo', 'dsh web: ' + url + '&redirect=bad',
    'dsh web: ' + url + ' extra', 'dsh web: http://127.0.0.1:65536/?token=demo', 'x dsh web: ' + url]) {
    assert.equal(loginFrom(line), undefined)
  }
})

test('Web launcher isolates its home and changes only the copied Host for non-executing previews', async t => {
  const { stage } = await launcher()
  const dir = await mkdtemp(join(tmpdir(), 'cloak-staging-test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const pkg = join(dir, 'source')
  await build(pkg)
  const host = await readFile(join(pkg, 'dsh', 'host.js'), 'utf8')
  const client = await readFile(join(pkg, 'client.js'), 'utf8')
  for (const preview of [false, true]) {
    const scope = join(dir, String(preview))
    const { env, args } = await stage(scope, preview, pkg)
    assert.equal(env.DSH_HOME, join(scope, 'home'))
    assert.equal(env.DSH_PERMISSION_MODE, undefined)
    assert.deepEqual(args, ['--profile', 'web', '--patch', 'verify.yml', '--host', '127.0.0.1', '--port', '0', '--no-open'])
    const patch = JSON.parse(await readFile(join(scope, 'verify.yml'), 'utf8'))
    assert.equal(patch[0].config.provider, 'cloak-web-test')
    assert.equal(patch.at(-1).insert[0].name, 'dsh-cloak')
    const bundle = join(scope, 'node_modules', 'dsh-cloak')
    assert.equal(await readFile(join(bundle, 'client.js'), 'utf8'), client)
    const copy = join(bundle, 'dsh', 'host.js')
    if (!preview) {
      assert.equal(await readFile(copy, 'utf8'), host)
      assert.equal((await import(pathToFileURL(copy))).name, 'dsh-cloak')
      continue
    }
    const { apply } = await import(pathToFileURL(copy))
    let tool, rpc
    apply({
      effect: start => t.after(start()), tools: { register: value => { tool = value } },
      connection: { rpc: { handle: (channel, callback) => { assert.equal(channel, '/dsh-cloak'); rpc = callback } } },
    })
    assert.equal(tool.name, 'cloak_test_prompt')
    assert.deepEqual(tool.parameters.properties.multi, { type: 'boolean' })
    assert.equal(tool.parameters.additionalProperties, false)
    const signal = new AbortController().signal
    const owner = { principal: { kind: 'owner' }, interactions: 'answer', signal }
    const sessionId = 'example-session'
    for (const multi of [false, true]) {
      const call = await step([input(multi ? 'cloak-preview-multi' : 'cloak-preview')], { tools: [tool] })
      for (const action of ['submit', 'cancel']) {
        const answer = tool.execute(JSON.parse(call.arguments), { agent: { id: sessionId }, signal })
        const { value: request } = await rpc('pending', { sessionId }, signal, owner)
        if (multi) {
          assert.deepEqual(request.missing, [{ name: 'DEMO_API_KEY', kind: 'env' }, { name: 'DEMO_CERT', kind: 'file' }])
          assert.equal(request.description, '预览 · 检查示例密钥与证书')
          assert.equal(request.command, 'test -n "$DEMO_API_KEY" && test -r "$DEMO_CERT"')
        } else {
          assert.deepEqual(request.missing, [{ name: 'TEST_PASSWORD', kind: 'env' }])
          assert.equal(request.description, '检查密码长度是否达到 8 位')
          assert.ok(request.command.startsWith('if [ "${#TEST_PASSWORD}" -ge 8 ]; then'))
          assert.match(request.command, /then printf "合格\\n"; else printf "不合格\\n"; fi$/)
          assert.equal(request.cwd, './demo')
        }
        const values = multi ? { DEMO_API_KEY: 'demo-123', DEMO_CERT: 'demo\nexample\n' } : { TEST_PASSWORD: 'demo-123' }
        const data = action === 'cancel' ? {} : { values, reuse: '15m' }
        assert.deepEqual((await rpc(action, { sessionId, requestId: request.requestId, ...data }, signal, owner)).value, { ok: true })
        assert.deepEqual(await answer, { submitted: action === 'submit' })
        assert.equal((await rpc('pending', { sessionId }, signal, owner)).value, null)
      }
    }
  }
  assert.equal(await readFile(join(pkg, 'dsh', 'host.js'), 'utf8'), host)
})
