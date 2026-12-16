// Operator-driven, offline DSH integration test. Never print raw DSH event payloads.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'

const actions = ['list', 'redact', 'nonzero', 'cancel', 'clear', 'finish']
const toolNames = ['list', 'run', 'clear'].map(tool => 'mcp__cloak__cloak_' + tool)
export const parseChoice = line => /^CLOAK_CHOOSE (START|EMPTY|CACHED|MASKED|EXIT_9|CANCELLED|CLEARED)$/.exec(line)?.[1]

export function patchFor(cwd) {
  return [
    { id: 'agent-default-model', config: { provider: 'cloak-test', model: 'manual' } },
    { id: 'session-title-llm', disabled: true },
    { insert: [
      { id: 'mcp-cloak', name: '@deepseek-ai/dsh-mcp-client', config: {
        serverName: 'cloak', transport: 'stdio', command: process.execPath, cwd,
        args: [fileURLToPath(new URL('../mcp-browser.mjs', import.meta.url)), new URL('../../dist/index.js', import.meta.url).href],
        startupTimeoutMs: 30_000, toolCallTimeoutMs: 330_000, failOnStartupError: true,
        reconnect: { enabled: false },
      } },
      { id: 'cloak-test-model', name: './provider.mjs' },
    ] },
  ]
}

export function makeEnvironment(dir, env = process.env) {
  const allowed = ['PATH', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'HOME', 'USERPROFILE', 'ProgramFiles', 'APPDATA', 'LOCALAPPDATA']
  return {
    ...Object.fromEntries(allowed.filter(key => env[key]).map(key => [key, env[key]])),
    DSH_HOME: join(dir, 'home'), DSH_TELEMETRY_DISABLED: '1',
  }
}

export function startDsh(cli, dir, args, env) {
  if (!isAbsolute(cli) || /["%&|<>^!\r\n]/.test(cli)) throw Error('INVALID_CLI')
  const windows = process.platform === 'win32'
  if (windows && basename(cli).toLowerCase() !== 'dsh.cmd') throw Error('INVALID_CLI')
  const [program, argv] = windows
    ? [join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/v:off', '/s', '/c', `""${cli}" ${args.join(' ')}"`]]
    : [cli, args]
  return spawn(program, argv, {
    cwd: dir, env, windowsVerbatimArguments: windows,
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  })
}

async function run(cli, dir) {
  await mkdir(join(dir, 'home'))
  await copyFile(new URL('./provider.mjs', import.meta.url), join(dir, 'provider.mjs'))
  await writeFile(join(dir, 'verify.yml'), JSON.stringify(patchFor(dir)), { flag: 'wx' })
  const args = ['--profile', 'headless', '--patch', 'verify.yml', '--json', '--permission-mode', 'read-only', '--approval-policy', 'never', 'cloak-test']
  const child = startDsh(cli, dir, args, makeEnvironment(dir))
  let session, completed = false, pending, calls = 0, results = 0, invalid = false
  const input = createInterface({ input: process.stdin, terminal: false })
  const out = createInterface({ input: child.stdout })
  const err = createInterface({ input: child.stderr })
  let waiting = false
  err.on('line', line => {
    const state = parseChoice(line)
    if (!state) return
    waiting = true
    console.log(`CLOAK_TEST previous=${state} tools=${toolNames.join(',')} choose=${actions.join('|')}`)
  })
  input.on('line', line => {
    if (!waiting) return
    const action = line.trim()
    if (!actions.includes(action)) return console.log('CLOAK_INVALID_CHOICE')
    waiting = false
    child.stdin.write(action + '\n')
  })
  input.on('close', () => child.stdin.end())
  child.stdin.on('error', () => { invalid = true })
  out.on('line', line => {
    let event
    try { event = JSON.parse(line) } catch { return }
    if (event.type === 'session') session = event.sessionId
    if (event.type === 'tool_call') {
      if (pending || !toolNames.includes(event.tool)) invalid = true
      pending = event.callId
      calls++
    }
    if (event.type === 'tool_result') {
      if (!pending || event.callId !== pending) invalid = true
      pending = undefined
      results++
    }
    if (event.type === 'final') {
      completed = !!session && session === event.sessionId && event.reason?.kind === 'completed' && event.text === 'CLOAK_DIALOG_OK'
    }
  })
  try {
    const [code] = await once(child, 'close')
    if (code !== 0 || !completed || calls < 6 || calls !== results || invalid) throw Error('DIALOG_FAILED')
    console.log(`CLOAK_DIALOG_OK calls=${calls} results=${results}`)
  } finally { input.close() }
}

async function main() {
  const cli = process.argv[2]
  if (!cli || cli === '--help') {
    console.log(`node tests/dsh/headless.mjs <absolute DSH CLI path>\n${actions.join(' ')}\nExample: list -> redact -> list -> nonzero -> cancel -> clear -> list -> finish`)
    return
  }
  await withScope(async dir => {
    console.log('CLOAK_TEST offline session: check redaction, reused names, exit 9, cancellation, clearing and empty cache.')
    await run(cli, dir)
  })
}

export async function withScope(run) {
  const dir = await mkdtemp(join(tmpdir(), 'cloak-dsh-test-'))
  const identity = await lstat(dir, { bigint: true })
  try {
    return await run(dir)
  } finally {
    const current = await lstat(dir, { bigint: true })
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino) throw Error('UNEXPECTED_DIR')
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch(() => { console.error('CLOAK_DIALOG_FAILED'); process.exitCode = 1 })
}
