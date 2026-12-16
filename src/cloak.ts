import { z } from 'zod/v4'
import { runBash } from './runner.js'

export const MAX_SECRET_BYTES = 64 * 1024
export const MAX_TOTAL_BYTES = 256 * 1024

// These names control shell startup, code loading or the host environment.
const reserved = /^(?:BASH(?:_.*)?|ENV|SHELLOPTS|SHELL|CDPATH|IFS|PATH|PATHEXT|PWD|OLDPWD|HOME|USERPROFILE|USER|USERNAME|LOGNAME|LANG|LC_.*|TMP|TEMP|TMPDIR|SYSTEMROOT|WINDIR|COMSPEC|MSYS.*|LD_.*|DYLD_.*|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONHOME|RUBYOPT|PERL5OPT|PS[0-4]|PROMPT_COMMAND|HISTFILE|SSH_ASKPASS|GIT_SSH_COMMAND|CLOAK_SHELL|_)$/i
export const nameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)
  .refine(name => !reserved.test(name), 'Reserved environment variable')
const text = z.string().regex(/\S/).refine(value => !value.includes('\0'))
export const runSchema = z.strictObject({
  command: text.optional(),
  script_path: text.optional(),
  description: text,
  secrets: z.array(z.strictObject({
    name: nameSchema,
    kind: z.enum(['env', 'file']).default('env'),
  })).min(1).max(16),
  cwd: text.optional(),
  timeoutMs: z.number().int().min(1).max(600_000).optional(),
})

export type RunInput = z.output<typeof runSchema>
export type SecretSpec = RunInput['secrets'][number]
export type Credential = SecretSpec & { value: string }
export type PromptRequest = {
  input: RunInput
  missing: SecretSpec[]
  signal: AbortSignal
  byteBudget?: number
  reusedUntil?: Record<string, number>
}
type Reuse = boolean | '15m' | '1h'
export type Prompt = (request: PromptRequest) => Promise<{ values: string[], reuse: Reuse } | null>
export type RunResult = { exit_code: number, stdout: string, stderr: string }
type Entry = { secret: Credential, revoked: AbortController, until?: number, timer?: NodeJS.Timeout }

async function ask(prompt: Prompt, request: PromptRequest) {
  const { signal } = request
  let cancel!: () => void
  const stop = new Promise<null>(resolve => { cancel = () => resolve(null) })
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await Promise.race([prompt(request), stop])
  } catch (e) {
    if (signal.aborted) return null
    if (e instanceof Error && ['PROMPT_TIMEOUT', 'BROWSER_OPEN_FAILED'].includes(e.message)) throw Error(e.message)
    throw Error('PROMPT_UNAVAILABLE')
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

function validate(secrets: Credential[]) {
  let total = 0
  for (const { value, kind } of secrets) {
    if (!value || typeof value !== 'string' || value.includes('\0') || (kind === 'env' && /[\r\n]/.test(value))) {
      throw Error('INVALID_CREDENTIAL')
    }
    const size = Buffer.byteLength(value)
    total += size
    if (size > MAX_SECRET_BYTES || total > MAX_TOTAL_BYTES) throw Error('INVALID_CREDENTIAL')
  }
}

export class Cloak {
  readonly #cache = new Map<string, Entry>()
  private busy = false

  constructor(private readonly prompt: Prompt) {}

  #forget(name: string): number {
    const entry = this.#cache.get(name)
    if (!entry) return 0
    this.#cache.delete(name)
    clearTimeout(entry.timer)
    entry.revoked.abort()
    return 1
  }

  // Timers may run late after sleep or a blocked event loop.
  #expire() {
    const now = Date.now()
    for (const [name, entry] of this.#cache) {
      if (entry.until !== undefined && now >= entry.until) this.#forget(name)
    }
  }

  #remember(secrets: Iterable<Credential>, reuse: Exclude<Reuse, false>) {
    const duration = reuse === true ? undefined : reuse === '15m' ? 900_000 : 3_600_000
    const now = Date.now()
    for (const secret of secrets) {
      const { name } = secret
      const entry: Entry = { secret, revoked: new AbortController() }
      if (duration !== undefined) {
        entry.until = now + duration
        entry.timer = setTimeout(() => this.#forget(name), duration).unref()
      }
      this.#cache.set(name, entry)
    }
  }

  list(): SecretSpec[] {
    this.#expire()
    return Array.from(this.#cache.values(), ({ secret: { name, kind } }) => ({ name, kind }))
  }

  clear(name?: string): number {
    this.#expire()
    if (name !== undefined) return this.#forget(name)
    const count = this.#cache.size
    for (const key of this.#cache.keys()) this.#forget(key)
    return count
  }

  async run(raw: unknown, signal = new AbortController().signal): Promise<RunResult> {
    if (signal.aborted) throw Error('CANCELLED')
    if (this.busy) throw Error('BUSY')
    const parsed = runSchema.safeParse(raw)
    if (!parsed.success) throw Error('INVALID_INPUT')
    const input = parsed.data
    if ((input.command === undefined) === (input.script_path === undefined)) throw Error('INVALID_INPUT')
    const names = new Set(input.secrets.map(s => s.name.toUpperCase()))
    if (names.size !== input.secrets.length) throw Error('INVALID_INPUT')
    this.#expire()
    let byteBudget = MAX_TOTAL_BYTES
    const deadlines = new Map<string, number>()
    const signals = [signal]
    const missing = input.secrets.filter(spec => {
      const saved = this.#cache.get(spec.name)
      if (!saved) return true
      if (saved.secret.kind !== spec.kind) throw Error('KIND_MISMATCH')
      byteBudget -= Buffer.byteLength(saved.secret.value)
      if (saved.until !== undefined) deadlines.set(spec.name, saved.until)
      signals.push(saved.revoked.signal)
      return false
    })
    // Each missing value must contain at least one UTF-8 byte.
    if (byteBudget < missing.length) throw Error('INVALID_CREDENTIAL')
    this.busy = true
    try {
      const provided = new Map<string, Credential>()
      let reuse: Reuse = false
      if (missing.length) {
        // Revoke only forms that depend on the evicted credentials.
        const waiting = AbortSignal.any(signals)
        const answer = await ask(this.prompt, {
          input, missing, signal: waiting, byteBudget, reusedUntil: Object.fromEntries(deadlines),
        })
        this.#expire()
        if (answer === null || waiting.aborted) throw Error('CANCELLED')
        if (!Array.isArray(answer.values) || answer.values.length !== missing.length ||
          (typeof answer.reuse !== 'boolean' && answer.reuse !== '15m' && answer.reuse !== '1h')) {
          throw Error('INVALID_CREDENTIAL')
        }
        missing.forEach((spec, i) => provided.set(spec.name, { ...spec, value: answer.values[i]! }))
        reuse = answer.reuse
      }
      const credentials = input.secrets.map(({ name }) => {
        const secret = provided.get(name) ?? this.#cache.get(name)?.secret
        if (!secret) throw Error('CANCELLED') // revoked during the prompt
        return secret
      })
      validate(credentials)
      if (reuse) this.#remember(provided.values(), reuse)
      return await runBash(input, credentials, signal)
    } finally {
      this.busy = false
    }
  }
}
