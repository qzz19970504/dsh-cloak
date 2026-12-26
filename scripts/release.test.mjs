import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const versions = { 'cloak-mcp': '0.1.0', 'dsh-cloak': '0.1.4' }

test('the public DSH index pins the native package, not the MCP source tree', async () => {
  const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))
  const native = await json('../dsh/package.json')
  const index = await json('../index.json')
  assert.equal(index.format, 1)
  const plugin = index.plugins.find(entry => entry.name === native.name)
  assert.ok(plugin?.title.zh && plugin.title.en && plugin.description.zh && plugin.description.en)
  const entry = plugin.versions.find(item => item.version === native.version)
  assert.equal(entry.engines.dsh, native.engines.dsh)
  assert.ok(Number.isInteger(entry.publishTimestamp) && entry.publishTimestamp > 0)
  assert.equal(entry.source.type, 'git')
  assert.equal(entry.source.url, 'https://github.com/qzz19970504/dsh-cloak')
  assert.match(entry.source.commit, /^[0-9a-f]{40}$/)
  assert.equal(entry.source.path, undefined)
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(readme.includes('https://raw.githubusercontent.com/qzz19970504/dsh-cloak/main/index.json'))
})

test('native builds use a versioned folder and exclude font assets and shared dist', async t => {
  const { build, defaultBundle } = await import('../dsh/build.mjs')
  assert.equal(defaultBundle, join(import.meta.dirname, '..', 'output', `dsh-bundle-${versions['dsh-cloak']}`))
  const dir = await mkdtemp(join(tmpdir(), 'cloak native build-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await build(dir)
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  assert.equal(pkg.version, versions['dsh-cloak'])
  const index = JSON.parse(await readFile(new URL('../index.json', import.meta.url), 'utf8'))
  const icon = await readFile(join(dir, pkg.exports['./icon']))
  assert.ok(icon.length <= 32 * 1024)
  assert.equal(index.plugins.find(p => p.name === pkg.name).icon, `data:image/svg+xml;base64,${icon.toString('base64')}`)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-theme'), 'load the theme provider before reading useTheme')
  assert.equal(pkg.files.includes('fonts'), false)
  assert.equal(existsSync(join(dir, 'fonts')), false)
  assert.deepEqual((await readdir(join(dir, 'dist'))).sort(), ['cloak.js', 'files.js', 'output.js', 'runner.js'])
  const client = await readFile(join(dir, 'client.js'), 'utf8')
  assert.ok(!/data:font|@font-face|woff2|CloakPixel/i.test(client), 'only use local system fonts')
  assert.ok(client.includes('createCloakPanel(React)'))
  assert.equal((await import(pathToFileURL(join(dir, 'dsh', 'host.js')))).name, 'dsh-cloak')
})

test('a native-only release keeps the previous archives and their checksums unchanged', async t => {
  const { release } = await import('./release.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'cloak upgrade-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const old = [
    'dsh-cloak-0.1.0.zip', 'cloak-mcp-0.1.0.zip', 'SHA256SUMS',
    'dsh-cloak-0.1.1.zip', 'dsh-cloak-0.1.1.zip.sha256',
    'dsh-cloak-0.1.2.zip', 'dsh-cloak-0.1.2.zip.sha256',
    'dsh-cloak-0.1.3.zip', 'dsh-cloak-0.1.3.zip.sha256',
  ]
  for (const name of old) await writeFile(join(dir, name), 'previous-' + name)
  await release(dir, { nativeOnly: true })
  for (const name of old) assert.ok((await readFile(join(dir, name), 'utf8')) === 'previous-' + name, name)
  const archive = `dsh-cloak-${versions['dsh-cloak']}.zip`
  assert.deepEqual((await readdir(dir)).sort(), [...old, archive, archive + '.sha256'].sort())
  const hash = createHash('sha256').update(await readFile(join(dir, archive))).digest('hex')
  assert.equal(await readFile(join(dir, archive + '.sha256'), 'utf8'), `${hash}  ${archive}\n`)
})

test('the extracted native archive opens a cancellable request for strict arguments with empty optional strings', async t => {
  const { release } = await import('./release.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'cloak strict-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  await release(dir, { nativeOnly: true })
  const archive = (await readdir(dir)).find(name => name.endsWith('.zip'))
  execFileSync('python', ['-m', 'zipfile', '-e', join(dir, archive), dir])
  const { apply } = await import(pathToFileURL(join(dir, archive.slice(0, -4), 'dsh', 'host.js')))
  const sessionId = 'release-check'
  const agent = { id: sessionId, session: { id: sessionId }, ctx: { effect: start => start() } }
  const signal = new AbortController().signal
  const owner = { principal: { kind: 'owner' }, interactions: 'answer', signal }
  let run, rpc
  await apply({
    effect: start => t.after(start()), agents: new Map([[sessionId, agent]]),
    tools: { register(tool) { if (tool.name === 'cloak_run') run = tool } },
    workingDirectory: { get: () => dir, host: () => undefined },
    sandboxPolicy: { resolve: () => ({ mode: 'danger-full-access' }) },
    connection: { rpc: { handle: (_channel, handler) => { rpc = handler } } },
  })
  const args = {
    description: 'Synthetic check', command: 'printf ok', script_path: '', cwd: '', timeoutMs: 5000,
    secrets: [{ name: 'DEMO_API_KEY', kind: 'env' }],
  }
  const result = run.execute(args, { agent, signal }).catch(error => error.message)
  const request = await Promise.race([
    rpc('pending', { sessionId, after: null, waitMs: 1000 }, signal, owner).then(reply => reply.value), result,
  ])
  assert.equal(request?.command, args.command, typeof request === 'string' ? request : 'expected a pending request')
  assert.equal(Object.hasOwn(request, 'script_path'), false)
  assert.equal(request.cwd, dir)
  assert.deepEqual(request.missing, args.secrets)
  assert.deepEqual((await rpc('cancel', { sessionId, requestId: request.requestId }, signal, owner)).value, { ok: true })
  assert.equal(await result, 'CANCELLED')
})

test('offline release is reproducible, ships licenses and starts without node_modules', async t => {
  assert.ok(existsSync(new URL('./release.mjs', import.meta.url)), 'add offline release builder')
  const { release } = await import('./release.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'cloak release test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const first = join(dir, 'a'), second = join(dir, 'b')
  await release(first)
  await release(second)
  const manifest = await readFile(join(first, 'SHA256SUMS'), 'utf8')
  assert.equal(await readFile(join(second, 'SHA256SUMS'), 'utf8'), manifest)
  assert.equal(manifest.trim().split('\n').length, 2)
  for (const [name, version] of Object.entries(versions)) {
    const base = `${name}-${version}`
    const archive = join(first, `${base}.zip`)
    const hash = createHash('sha256').update(await readFile(archive)).digest('hex')
    assert.ok(manifest.includes(`${hash}  ${base}.zip\n`))
    execFileSync('python', ['-m', 'zipfile', '-e', archive, dir])
    const folder = join(dir, base)
    const files = (await readdir(folder, { recursive: true })).map(f => f.replaceAll('\\', '/'))
    const pkg = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))
    assert.equal(pkg.name, name)
    assert.equal(pkg.version, version)
    assert.ok(files.includes('README.md') && files.includes('CHANGELOG.md'))
    const readme = await readFile(join(folder, 'README.md'), 'utf8')
    assert.ok(readme.includes(`${base}.zip`), `missing ${base}.zip installation instructions`)
    assert.doesNotMatch(files.join('\n'), /\.env|\.git|node_modules|\.log|\.map|\.ts\b|tests?\/|scripts\/|fixture|\.playwright/i)
    assert.equal(pkg.devDependencies, undefined)
    if (name === 'dsh-cloak') {
      assert.ok(readme.includes(`output/dsh-bundle-${version}`))
      assert.ok((await readFile(join(folder, 'CHANGELOG.md'), 'utf8')).includes(`## ${name} ${version}\n`))
      const source = await readFile(join(folder, 'client.js'), 'utf8')
      assert.ok(!/cloak_test_prompt|TEST_PASSWORD|cloak-preview/.test(source), 'preview content must stay out of the native client')
      assert.doesNotMatch(files.join('\n'), /fonts|\.woff2/i)
      for (const file of ['vendor/zod/LICENSE', 'client.js', 'icon.svg', 'cordis.patch.yml']) assert.ok(files.includes(file), file)
      assert.equal((await import(pathToFileURL(join(folder, 'dsh', 'host.js')))).name, name)
      continue
    }
    assert.ok(files.includes('licenses/@modelcontextprotocol/sdk/LICENSE'))
    assert.ok(files.includes('licenses/zod/LICENSE'))
    assert.deepEqual(files.filter(f => f.endsWith('.js')), ['dist/index.js'])
    const client = new Client({ name: 'release-test', version: '1' })
    const transport = new StdioClientTransport({ command: process.execPath, args: [join(folder, 'dist', 'index.js')], cwd: folder, stderr: 'pipe' })
    try {
      await client.connect(transport)
      assert.deepEqual(client.getServerVersion(), { name, version })
      assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), ['cloak_clear', 'cloak_list', 'cloak_run'])
      assert.equal((await client.callTool({ name: 'cloak_list', arguments: {} })).content[0].text, '[]')
    } finally { await client.close() }
  }
})
