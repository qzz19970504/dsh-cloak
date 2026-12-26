import { randomUUID } from 'node:crypto'
import { MAX_SECRET_BYTES, MAX_TOTAL_BYTES } from '../dist/cloak.js'

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const failure = code => ({ ok: false, error: { code, message: code, details: {} } })
const invalid = error => ({ ok: false, error })

// Values enter only here. Never return validation details or reflect an RPC payload.
function answer({ values, reuse }, { missing, byteBudget }) {
  if (typeof reuse !== 'boolean' && reuse !== '15m' && reuse !== '1h') return
  if (!exact(values, missing.map(s => s.name))) return
  const ordered = []
  let total = 0
  for (const { name, kind } of missing) {
    const value = values[name]
    if (typeof value !== 'string' || !value || value.length > MAX_SECRET_BYTES || !value.isWellFormed()
      || value.includes('\0') || (kind === 'env' && /[\r\n]/.test(value))) return
    const size = Buffer.byteLength(value)
    total += size
    if (size > MAX_SECRET_BYTES || total > byteBudget) return
    ordered.push(value)
  }
  return { values: ordered, reuse }
}

export class SidebarBridge {
  #pending = new Map()
  #waiting = new Map()
  #revision = randomUUID()
  #closed = false

  #notify(id) {
    this.#revision = randomUUID()
    for (const settle of this.#waiting.get(id) ?? []) settle()
    // null is the single sidebar subscription, independent of the open form.
    for (const settle of this.#waiting.get(null) ?? []) settle()
  }

  #current(id) {
    const request = this.#pending.get(id)
    const expiresAt = request?.details.expiresAt
    if (expiresAt != null && expiresAt <= Date.now()) request.cancel()
    return this.#pending.get(id)
  }

  request(sessionId, { input, missing, signal, byteBudget = MAX_TOTAL_BYTES, reusedUntil = {} }, allowed) {
    if (this.#closed || signal.aborted) return Promise.resolve(null)
    if (this.#pending.has(sessionId)) throw Error('BUSY')
    const names = new Set(missing.map(s => s.name))
    const reused = input.secrets.map(s => s.name).filter(name => !names.has(name))
    // Input has no time limit. Only a credential this request relies on can expire.
    const deadlines = Object.values(reusedUntil)
    const expiresAt = deadlines.length ? Math.min(...deadlines) : null
    if (expiresAt !== null && expiresAt <= Date.now()) return Promise.resolve(null)
    const details = {
      sessionId, requestId: randomUUID(), description: input.description, cwd: input.cwd, expiresAt,
      ...(input.command === undefined ? { script_path: input.script_path } : { command: input.command }),
      missing: missing.map(({ name, kind }) => ({ name, kind })), reused, reusedUntil, byteBudget,
    }
    return new Promise(resolve => {
      const finish = result => {
        if (this.#pending.get(sessionId)?.details !== details) return
        this.#pending.delete(sessionId)
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        this.#notify(sessionId)
        resolve(result)
      }
      const cancel = () => finish(null)
      const timer = expiresAt === null ? undefined : setTimeout(cancel, expiresAt - Date.now())
      signal.addEventListener('abort', cancel, { once: true })
      this.#pending.set(sessionId, { details, finish, cancel, allowed, key: randomUUID() })
      this.#notify(sessionId)
    })
  }

  #wait(sessionId, waitMs, signal) {
    const listeners = this.#waiting.get(sessionId) ?? new Set()
    this.#waiting.set(sessionId, listeners)
    return new Promise(resolve => {
      const settle = () => {
        clearTimeout(timer)
        listeners.delete(settle)
        if (!listeners.size) this.#waiting.delete(sessionId)
        signal.removeEventListener('abort', settle)
        resolve()
      }
      const timer = setTimeout(settle, waitMs)
      listeners.add(settle)
      signal.addEventListener('abort', settle, { once: true })
    })
  }

  async #poll(sessionId, after, waitMs, signal) {
    const current = sessionId === null ? this.#revision : this.#current(sessionId)?.details.requestId ?? null
    if (waitMs && current === after) await this.#wait(sessionId, waitMs, signal)
    if (signal.aborted || this.#closed) return null
    if (sessionId !== null) return this.#current(sessionId)?.details ?? null

    // The sidebar never needs prompt details or an ID that can answer a request.
    const sessions = []
    for (const id of this.#pending.keys()) {
      const request = this.#current(id)
      if (request) sessions.push({ sessionId: id, key: request.key })
    }
    return { revision: this.#revision, sessions }
  }

  #respond(endpoint, payload) {
    const keys = ['sessionId', 'requestId']
    if (endpoint === 'submit') keys.push('values', 'reuse')
    if (!exact(payload, keys)) return invalid('INVALID_INPUT')
    const request = this.#current(payload.sessionId)
    if (!request || request.details.requestId !== payload.requestId) return invalid('STALE_REQUEST')
    if (endpoint === 'cancel') request.cancel()
    else {
      if (!request.allowed()) {
        request.cancel()
        return invalid('STALE_REQUEST')
      }
      const result = answer(payload, request.details)
      if (!result) return invalid('INVALID_CREDENTIAL')
      request.finish(result)
    }
    return { ok: true }
  }

  // The Host authenticates the peer before dispatch. Only interactive owners may answer.
  async handle(endpoint, payload, signal, peer) {
    try {
      if (this.#closed || peer?.principal?.kind !== 'owner' || peer.interactions !== 'answer'
        || peer.signal.aborted || signal.aborted) return failure('FORBIDDEN')
      const sidebar = endpoint === 'waiting'
      if (!record(payload) || (!sidebar && (typeof payload.sessionId !== 'string' || !payload.sessionId))) return failure('INVALID_INPUT')
      if (sidebar || endpoint === 'pending') {
        const { after, waitMs = 0 } = payload
        const keys = sidebar ? ['after', 'waitMs'] : ['sessionId', 'after', 'waitMs']
        if (Object.keys(payload).some(key => !keys.includes(key))
          || (after != null && typeof after !== 'string') || !Number.isInteger(waitMs) || waitMs < 0 || waitMs > 10_000) return failure('INVALID_INPUT')
        const active = AbortSignal.any([signal, peer.signal])
        const value = await this.#poll(sidebar ? null : payload.sessionId, after, waitMs, active)
        return { ok: true, value: active.aborted ? null : structuredClone(value) }
      }
      if (endpoint !== 'submit' && endpoint !== 'cancel') return failure('INVALID_INPUT')
      return { ok: true, value: this.#respond(endpoint, payload) }
    } catch {
      return failure('INVALID_INPUT')
    }
  }

  close() {
    this.#closed = true
    for (const request of this.#pending.values()) request.cancel()
    for (const id of this.#waiting.keys()) this.#notify(id)
  }
}
