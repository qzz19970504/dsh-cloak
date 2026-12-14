import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { Credential, RunInput, RunResult } from './cloak.js'
import { systemTool, withFiles } from './files.js'
import { masks, Output } from './output.js'

const windows = process.platform === 'win32'
const exec = promisify(execFile)

function windowsShells(): string[] {
  const candidates: string[] = []
  const prepared = join(homedir(), '.dsh', 'dsh-ops', 'shells', 'niubash-prepared')
  if (existsSync(prepared)) {
    const dirs = readdirSync(prepared, { withFileTypes: true })
      .filter(d => d.isDirectory() && /^[a-f0-9]{64}$/i.test(d.name))
      .map(d => join(prepared, d.name))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    for (const dir of dirs) candidates.push(join(dir, 'winuxcmd', 'usr', 'bin', 'bash.exe'))
  }
  for (const dir of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], join(homedir(), 'AppData', 'Local', 'Programs')]) {
    if (dir) candidates.push(join(dir, 'Git', 'usr', 'bin', 'bash.exe'))
  }
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (isAbsolute(dir) && !/[\\/](?:WindowsApps|System32|Sysnative)(?:[\\/]|$)/i.test(dir)) candidates.push(join(dir, 'bash.exe'))
  }
  return candidates
}

function resolveShell(): string {
  try {
    const override = process.env.CLOAK_SHELL
    const candidates = override !== undefined ? [override]
      : windows ? windowsShells() : ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash']
    for (const path of candidates) {
      if (windows && /[\\/]WindowsApps[\\/]/i.test(path)) continue
      if (isAbsolute(path) && statSync(path, { throwIfNoEntry: false })?.isFile()) return path
    }
  } catch { /* Never forward filesystem diagnostics or configuration values. */ }
  throw Error('SHELL_UNAVAILABLE')
}

function environment(shell: string, credentials: Credential[], paths: Record<string, string>) {
  const env: NodeJS.ProcessEnv = Object.create(null)
  for (const name of ['HOME', 'USERPROFILE', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ']) {
    if (process.env[name] !== undefined) env[name] = process.env[name]
  }
  const search = (process.env.PATH ?? '').split(delimiter).filter(dir => isAbsolute(dir))
  if (windows) search.unshift(dirname(shell))
  env.PATH = search.join(delimiter)
  for (const secret of credentials) {
    env[secret.name] = secret.kind === 'file' ? paths[secret.name] : secret.value
  }
  return env
}

async function stopTree(child: ChildProcess) {
  if (child.pid === undefined) return
  try {
    if (windows) {
      await exec(systemTool('taskkill'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 })
    } else {
      process.kill(-child.pid, 'SIGKILL')
    }
  } catch {
    // A process may already have exited between receiving the signal and cleanup.
    child.kill('SIGKILL')
  }
}

async function execute(shell: string, input: RunInput, env: NodeJS.ProcessEnv, secrets: Credential[], signal: AbortSignal): Promise<RunResult> {
  const args = ['--noprofile', '--norc']
  if (input.command !== undefined) args.push('-c', input.command)
  else {
    // Bash searches PATH for a missing bare script. Keep it relative to cwd.
    const script = windows ? input.script_path!.replaceAll('\\', '/') : input.script_path!
    args.push('--', script.includes('/') ? script : `./${script}`)
  }
  const rules = masks(secrets)
  const stdout = new Output(rules)
  const stderr = new Output(rules)
  if (signal.aborted) throw Error('CANCELLED')
  const child = spawn(shell, args, {
    env, cwd: input.cwd, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let timedOut = false
  let failed = false
  let stopping: Promise<void> | undefined
  const stop = () => {
    stopping ??= stopTree(child).finally(() => {
      // Detached descendants may retain inherited pipes past termination.
      child.stdout.destroy()
      child.stderr.destroy()
    })
  }
  const onError = () => { failed = true; stop() }
  child.stdout.on('data', stdout.push).on('error', onError)
  child.stderr.on('data', stderr.push).on('error', onError)
  child.on('error', onError)
  signal.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(() => { timedOut = true; stop() }, input.timeoutMs ?? 120_000)
  try {
    const code = await new Promise<number | null>(resolve => child.once('close', resolve))
    await stopping
    if (signal.aborted) throw Error('CANCELLED')
    if (failed) throw Error('RUN_FAILED')
    return {
      exit_code: timedOut ? 124 : code ?? 1,
      stdout: stdout.finish(),
      stderr: stderr.finish(timedOut ? '\n[TIMEOUT]' : ''),
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    for (const { needle } of rules) needle.fill(0)
  }
}

export async function runBash(input: RunInput, credentials: Credential[], signal: AbortSignal): Promise<RunResult> {
  const shell = resolveShell()
  try {
    return await withFiles(credentials, async paths => {
      try {
        return await execute(shell, input, environment(shell, credentials, paths), credentials, signal)
      } catch {
        throw Error(signal.aborted ? 'CANCELLED' : 'RUN_FAILED')
      }
    })
  } catch (e) {
    if (e instanceof Error && ['CANCELLED', 'RUN_FAILED'].includes(e.message)) throw e
    throw Error('FILE_ERROR')
  }
}
