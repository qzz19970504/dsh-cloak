import { execFile } from 'node:child_process'
import { lstat, mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Credential } from './cloak.js'

const exec = promisify(execFile)
const helperOptions = { windowsHide: true, timeout: 3000, killSignal: 'SIGKILL' } as const
const windows = process.platform === 'win32'
export const systemTool = (name: string) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name + '.exe')

export function normalizeFile(value: string): string {
  const text = value.replaceAll('\r\n', '\n')
  return text.endsWith('\n') ? text : text + '\n'
}

// A SID also works for domain accounts and non-ASCII Windows user names.
async function ownerSid(): Promise<string> {
  const { stdout } = await exec(systemTool('whoami'), ['/user', '/fo', 'csv', '/nh'], helperOptions)
  const sid = stdout.match(/S-1-\d+(?:-\d+)+/)?.[0]
  if (!sid) throw new Error('Cannot resolve Windows account')
  return '*' + sid
}

async function restrict(path: string, grant: string) {
  await exec(systemTool('icacls'), [path, '/inheritance:r', '/grant:r', grant, '/L'], helperOptions)
}

export async function withFiles<T>(secrets: Credential[], use: (paths: Record<string, string>) => Promise<T>): Promise<T> {
  const files = secrets.filter(s => s.kind === 'file')
  const paths: Record<string, string> = Object.create(null)
  if (!files.length) return use(paths)
  const owner = windows ? await ownerSid() : ''
  const dir = await mkdtemp(join(tmpdir(), 'cloak-'))
  const dirInfo = await lstat(dir, { bigint: true })
  const created = new Map<string, bigint>()
  try {
    if (windows) await restrict(dir, `${owner}:(OI)(CI)F`)
    for (const [i, { name, value }] of files.entries()) {
      const path = join(dir, `key-${i}`)
      const handle = await open(path, 'wx', 0o600)
      paths[name] = path
      try {
        // The already-open writer keeps its handle. New opens get read access only.
        if (windows) {
          created.set(path, (await handle.stat({ bigint: true })).ino)
          await restrict(path, `${owner}:R`)
        }
        await handle.writeFile(normalizeFile(value), 'utf8')
      } finally {
        await handle.close()
      }
    }
    return await use(paths)
  } finally {
    const current = await lstat(dir, { bigint: true })
    if (!current.isDirectory() || current.dev !== dirInfo.dev || current.ino !== dirInfo.ino) {
      throw Error('FILE_ERROR')
    }
    // Windows libuv needs write attributes to unlink. Only grant the owner
    // modify access, after execution and only to the original private files.
    await Promise.allSettled(Array.from(created, async ([path, ino]) => {
      const info = await lstat(path, { bigint: true })
      if (info.isFile() && info.nlink === 1n && info.ino === ino && info.dev === dirInfo.dev) {
        await restrict(path, `${owner}:M`)
      }
    }))
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 })
  }
}
