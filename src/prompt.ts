import { spawn } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { MAX_SECRET_BYTES as MAX_FIELD, MAX_TOTAL_BYTES as MAX_TOTAL, type PromptRequest } from './cloak.js'
import { page } from './page.js'

const MAX_BODY = MAX_TOTAL * 6 + 16 * 1024 // JSON escaping plus field names

type Answer = { values: string[], reuse: boolean | '15m' | '1h' } | null

// URL is generated locally. Never delegate it to a shell, or echo opener diagnostics.
function openSystemBrowser(url: string): Promise<void> {
  const win = process.platform === 'win32'
  const system = resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const program = win ? resolve(system, 'rundll32.exe') : process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open'
  const args = win ? [resolve(system, 'url.dll') + ',FileProtocolHandler', url] : [url]
  return new Promise((done, fail) => {
    const child = spawn(program, args, { windowsHide: true, stdio: 'ignore', shell: false })
    child.once('error', fail)
    child.once('exit', code => code === 0 ? done() : fail())
    child.unref()
  })
}

function exactKeys(obj: unknown, keys: string[]): obj is Record<string, unknown> {
  return !!obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k))
}

function submission(body: unknown, missing: PromptRequest['missing'], budget: number): Answer {
  if (!exactKeys(body, ['values', 'reuse'])) return null
  const { reuse } = body
  if (typeof reuse !== 'boolean' && reuse !== '15m' && reuse !== '1h') return null
  if (!exactKeys(body.values, missing.map(s => s.name))) return null
  let total = 0
  const values: string[] = []
  for (const { name, kind } of missing) {
    const value = body.values[name]
    if (typeof value !== 'string' || !value || value.includes('\0') || !value.isWellFormed()) return null
    if (kind === 'env' && /[\r\n]/.test(value)) return null
    const size = Buffer.byteLength(value)
    total += size
    if (size > MAX_FIELD || total > budget) return null
    values.push(value)
  }
  return { values, reuse }
}

function readJson(req: IncomingMessage, res: ServerResponse, accept: (body: unknown) => void) {
  const chunks: Buffer[] = []
  let size = 0
  req.on('error', () => res.destroy())
  req.on('data', (chunk: Buffer) => {
    if (res.writableEnded) return
    size += chunk.length
    if (size > MAX_BODY) {
      chunks.length = 0
      res.writeHead(413).end()
    } else chunks.push(chunk)
  })
  req.on('end', () => {
    if (res.writableEnded || res.destroyed) return
    let body: unknown
    try {
      body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    } catch {
      res.writeHead(400).end()
      return
    }
    accept(body)
  })
}

/** One authenticated submission (or cancellation) per loopback listener. */
export async function requestSecrets(
  { input, missing, signal, byteBudget, reusedUntil }: PromptRequest,
  openBrowser: (url: string) => Promise<void> = openSystemBrowser,
  timeoutMs = 180_000,
): Promise<Answer> {
  if (signal.aborted) return null
  const token = randomBytes(32).toString('base64url')
  const expected = Buffer.from('Bearer ' + token)
  // Project metadata only. Never serialize the runtime's input object directly.
  const names = new Set(missing.map(s => s.name))
  const reused = input.secrets.map(s => s.name).filter(name => !names.has(name))
  const deadlines = Object.fromEntries(reused.flatMap(name => {
    const until = reusedUntil?.[name]
    return typeof until === 'number' && Number.isSafeInteger(until) ? [[name, until]] : []
  }))
  const budget = Math.min(byteBudget ?? MAX_TOTAL, MAX_TOTAL)
  const deadline = Date.now() + timeoutMs
  const expiresAt = Math.min(deadline, ...Object.values(deadlines))
  if (expiresAt < deadline && expiresAt <= Date.now()) return null
  const details = JSON.stringify({
    description: input.description, command: input.command, script_path: input.script_path,
    cwd: resolve(input.cwd ?? '.'), expiresAt,
    missing: missing.map(({ name, kind }) => ({ name, kind })),
    reused, reusedUntil: reusedUntil ? deadlines : undefined,
    byteBudget: byteBudget === undefined ? undefined : budget,
  })
  return new Promise<Answer>((done, fail) => {
    let host = ''
    let settled = false
    const server = createServer({ maxHeaderSize: 8192 }, (req, res) => {
      const nonce = randomBytes(18).toString('base64')
      res.setHeader('Connection', 'close')
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`)
      const reject = (status: number) => { res.writeHead(status).end() }
      if (settled) return reject(410)
      const headers = req.headersDistinct
      if (headers.host?.length !== 1 || req.headers.host !== host) return reject(403)
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page(nonce))
        return
      }
      if (req.method !== 'POST' || !['/details', '/submit', '/cancel'].includes(req.url ?? '')) return reject(404)
      const auth = Buffer.from(req.headers.authorization ?? '')
      if (headers.origin?.length !== 1 || req.headers.origin !== 'http://' + host || headers.authorization?.length !== 1
        || auth.length !== expected.length || !timingSafeEqual(auth, expected)) return reject(403)
      if (headers['content-type']?.length !== 1 || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) return reject(415)
      if (Number(req.headers['content-length']) > MAX_BODY) return reject(413)
      readJson(req, res, body => {
        if (settled || Date.now() >= expiresAt) return reject(410)
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        if (req.url !== '/submit' && !exactKeys(body, [])) return reject(400)
        if (req.url === '/details') {
          res.end(details)
          return
        }
        const answer = req.url === '/cancel' ? null : submission(body, missing, budget)
        if (req.url === '/submit' && !answer) return reject(400)
        finish(answer, res)
      })
    })
    // Acquire the one-shot lock before acknowledging. Flush only the winner's short reply.
    function finish(outcome: Answer | Error, res?: ServerResponse) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      server.close(() => outcome instanceof Error ? fail(outcome) : done(outcome))
      if (res) {
        res.once('close', () => server.closeAllConnections())
        res.end('{"ok":true}')
      } else server.closeAllConnections()
    }
    const abort = () => finish(null)
    const expire = () => finish(expiresAt < deadline ? null : new Error('PROMPT_TIMEOUT'))
    const timer = setTimeout(expire, Math.max(0, expiresAt - Date.now()))
    server.on('error', () => finish(new Error('PROMPT_UNAVAILABLE')))
    server.setTimeout(10_000)
    server.listen(0, '127.0.0.1', () => {
      if (settled) return void server.close()
      if (signal.aborted) return abort()
      if (Date.now() >= expiresAt) return expire()
      signal.addEventListener('abort', abort, { once: true })
      const address = server.address()
      if (!address || typeof address === 'string') return finish(new Error('PROMPT_UNAVAILABLE'))
      host = '127.0.0.1:' + address.port
      Promise.resolve().then(() => openBrowser(`http://${host}/#${token}`)).catch(() => finish(new Error('BROWSER_OPEN_FAILED')))
    })
  })
}
