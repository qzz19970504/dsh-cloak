// Disposable DSH Web host. Only status codes and test instructions reach the terminal.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeEnvironment, startDsh, withScope } from './headless.mjs'
import { defaultBundle } from '../../dsh/build.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const session = 'cloak-side'
const patch = [
  { id: 'agent-default-model', config: { provider: 'cloak-web-test', model: 'sidebar' } },
  { id: 'session-title-llm', disabled: true },
  { insert: [{ id: 'cloak', name: 'dsh-cloak' }, { id: 'cloak-test-model', name: './web-provider.mjs' }] },
]

export async function stage(dir, preview, bundle = defaultBundle) {
  const pkg = JSON.parse(await readFile(join(bundle, 'package.json'), 'utf8'))
  if (pkg.name !== 'dsh-cloak' || pkg.exports?.['.'] !== './dsh/host.js') throw Error('UNEXPECTED_BUNDLE')
  const env = { ...makeEnvironment(dir), HOME: dir, USERPROFILE: dir }
  await mkdir(env.DSH_HOME, { recursive: true })
  const copy = join(dir, 'node_modules', pkg.name)
  await cp(bundle, copy, { recursive: true, force: false, errorOnExist: true })
  if (preview) await copyFile(new URL('./web-preview.mjs', import.meta.url), join(copy, 'dsh', 'host.js'))
  for (const file of ['provider.mjs', 'web-provider.mjs']) await copyFile(new URL(file, import.meta.url), join(dir, file))
  await writeFile(join(dir, 'verify.yml'), JSON.stringify(patch), { flag: 'wx' })
  const args = ['--profile', 'web', '--patch', 'verify.yml', '--host', '127.0.0.1', '--port', '0', '--no-open']
  return { env, args }
}

export function loginFrom(line) {
  const match = /^dsh web: (http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/\?token=[a-zA-Z0-9._~-]+)$/.exec(line)
  return match && Number(match[2]) <= 65535 ? match[1] : undefined
}

async function playwright(dir, action, url = '') {
  const cli = ['--offline', '--yes', '--package', '@playwright/cli', '--']
  if (action === 'open') cli.push('node', 'tests/dsh/web-open.mjs')
  else cli.push('playwright-cli', `--session=${session}`, '--json', action)
  const win = process.platform === 'win32'
  const child = spawn(win ? join(process.env.SystemRoot, 'System32', 'cmd.exe') : 'npx',
    win ? ['/d', '/v:off', '/s', '/c', 'npx.cmd ' + cli.join(' ')] : cli, {
      cwd: root, env: { ...makeEnvironment(dir), NO_UPDATE_NOTIFIER: '1' },
      windowsVerbatimArguments: win, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, timeout: 60_000,
    })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
  child.stdin.on('error', () => {})
  child.stdin.end(url)
  const [code] = await once(child, 'close')
  if (code !== 0) throw Error('CLI_FAILED')
  const data = JSON.parse(output)
  if (data.isError) throw Error('CLI_FAILED')
  return data
}

async function run(cli, preview, dir) {
  const { env, args } = await stage(dir, preview)
  const sessions = await playwright(dir, 'list')
  if (sessions.browsers.some(b => b.name === session)) throw Error('SESSION_BUSY')
  const child = startDsh(cli, dir, args, env)
  const closed = once(child, 'close')
  const out = createInterface({ input: child.stdout })
  child.stderr.resume()
  child.stdin.on('error', () => {})
  const input = createInterface({ input: process.stdin, terminal: false })
  const stop = () => { if (!child.stdin.writableEnded) child.stdin.end('stop\n') }
  input.on('line', value => { if (value.trim() === 'stop') stop() })
  input.on('close', stop)
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  let browser = false
  const deadline = setTimeout(stop, 90_000)
  try {
    const url = await Promise.race([
      new Promise(resolve => out.on('line', line => { const url = loginFrom(line); if (url) resolve(url) })),
      closed.then(() => { throw Error('HOST_FAILED') }),
    ])
    clearTimeout(deadline)
    await playwright(dir, 'open', url)
    browser = true
    const choices = preview ? 'cloak-preview|cloak-preview-multi' : 'cloak-test|cloak-strict|cloak-multi'
    console.log(`CLOAK_WEB_READY session=${session} send=${choices} stop=stop`)
    if ((await closed)[0] !== 0) throw Error('HOST_FAILED')
  } finally {
    clearTimeout(deadline)
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    stop()
    input.close()
    out.close()
    await closed
    if (browser) await playwright(dir, 'close')
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , cli, mode] = process.argv
  if (!cli || cli === '--help') console.log('node tests/dsh/web.mjs <absolute DSH CLI path> [--preview]\nType stop to exit.')
  else {
    try {
      if (mode !== undefined && mode !== '--preview') throw Error('INVALID_MODE')
      await withScope(dir => run(cli, mode === '--preview', dir))
      console.log('CLOAK_WEB_STOPPED')
    } catch (e) {
      const known = ['INVALID_MODE', 'INVALID_CLI', 'SESSION_BUSY', 'CLI_FAILED', 'HOST_FAILED', 'UNEXPECTED_BUNDLE']
      console.error(`CLOAK_WEB_${known.includes(e.message) ? e.message : 'FAILED'}`)
      process.exitCode = 1
    }
  }
}
