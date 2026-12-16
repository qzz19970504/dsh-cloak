import { isAbsolute, resolve } from 'node:path'
import { Cloak, nameSchema, runSchema } from '../dist/cloak.js'
import { SidebarBridge } from './bridge.js'

export const name = 'dsh-cloak'
export const inject = ['tools', 'agents', 'workingDirectory', 'sandboxPolicy', 'connection', 'webServer']

const text = { type: 'string' }
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false })
const secret = { name: text, kind: { type: 'string', enum: ['env', 'file'] } }
const parameters = object({
  description: text,
  command: { ...text, description: 'Local Bash command. Omit or leave empty when using script_path.' },
  script_path: { ...text, description: 'Local Bash script path. Omit or leave empty when using command.' },
  secrets: { type: 'array', items: object(secret, ['name']), description: 'Credential names only. Read "$NAME" as an env value (default) or temporary file path (file).' },
  cwd: { ...text, description: 'Omitted or empty uses the current session directory.' },
  timeoutMs: { type: 'integer', description: 'Command timeout in ms, 1–600000. Defaults to 120000.' },
}, ['description', 'secrets'])
const errors = new Set(['BUSY', 'INVALID_INPUT', 'INVALID_CREDENTIAL', 'KIND_MISMATCH', 'CANCELLED',
  'PROMPT_TIMEOUT', 'PROMPT_UNAVAILABLE', 'FILE_ERROR', 'SHELL_UNAVAILABLE', 'HOST_UNSUPPORTED', 'SANDBOX_DENIED'])

export function apply(ctx) {
  const bridge = new SidebarBridge()
  const sessions = new Map()
  let closed = false

  // The runtime launches a local process directly. A sidebar response grants no sandbox override.
  function check(agent) {
    if (closed || !agent?.session || agent.id !== agent.session.id || ctx.agents.get(agent.id) !== agent) throw Error('CANCELLED')
    if (ctx.workingDirectory.host(agent.session)) throw Error('HOST_UNSUPPORTED')
    if (ctx.sandboxPolicy.resolve({ session: agent.session }).mode !== 'danger-full-access') throw Error('SANDBOX_DENIED')
  }

  function sessionFor(agent) {
    if (closed || !agent?.session || agent.id !== agent.session.id || ctx.agents.get(agent.id) !== agent) throw Error('CANCELLED')
    const existing = sessions.get(agent.id)
    if (existing) {
      if (existing.agent !== agent) throw Error('CANCELLED')
      return existing
    }
    const lifetime = new AbortController()
    const running = new Set()
    const runtime = new Cloak(request => bridge.request(agent.id, request, () => {
      try { check(agent); return !lifetime.signal.aborted } catch { return false }
    }))
    const dispose = agent.ctx.effect(() => async () => {
      sessions.delete(agent.id)
      lifetime.abort()
      runtime.clear()
      await Promise.allSettled(running)
    })
    const state = { agent, runtime, dispose, running, signal: lifetime.signal }
    sessions.set(agent.id, state)
    return state
  }

  ctx.effect(() => async () => {
    closed = true
    bridge.close()
    await Promise.allSettled(Array.from(sessions.values(), entry => entry.dispose()))
  })
  ctx.connection.rpc.handle('/dsh-cloak', bridge.handle.bind(bridge))

  function register(name, description, parameters, schema, execute) {
    ctx.tools.register({
      name, description, parameters,
      output: { schema, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      async execute(args, exec) {
        try {
          if (exec.signal.aborted) throw Error('CANCELLED')
          if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('INVALID_INPUT')
          return await execute(args, exec, sessionFor(exec.agent))
        } catch (error) {
          throw Error(error instanceof Error && errors.has(error.message) ? error.message : 'RUN_FAILED')
        }
      },
    })
  }

  register('cloak_run', 'Run local Bash using the Cloak panel. Set exactly one of command or script_path. Never include credential values in arguments or print them. Check exit_code. After an error, do not retry unchanged.',
    parameters, object({ exit_code: { type: 'integer' }, stdout: text, stderr: text }), async (args, exec, state) => {
      if (exec.host) throw Error('HOST_UNSUPPORTED')
      check(exec.agent)
      // Strict tool clients can fill unused optional fields with empty strings.
      // Keep the original call intact and preserve nonempty Bash text verbatim.
      const fields = { ...args }
      for (const key of ['command', 'script_path', 'cwd']) {
        if (fields[key] === '') delete fields[key]
      }
      const parsed = runSchema.safeParse(fields)
      if (!parsed.success) throw Error('INVALID_INPUT')
      const root = ctx.workingDirectory.get(exec.agent.session)
      if (!isAbsolute(root)) throw Error('INVALID_INPUT')
      const input = { ...parsed.data, cwd: resolve(root, parsed.data.cwd ?? '.') }
      const work = state.runtime.run(input, AbortSignal.any([exec.signal, state.signal]))
      state.running.add(work)
      try { return await work } finally { state.running.delete(work) }
    })
  register('cloak_list', 'List reusable credential names and kinds in this session.',
    object({}), { type: 'array', items: object(secret) }, (args, _exec, state) => {
      if (Object.keys(args).length) throw Error('INVALID_INPUT')
      return state.runtime.list()
    })
  register('cloak_clear', 'Forget one reusable credential in this session, or all if name is omitted.',
    object({ name: text }, []), object({ cleared: { type: 'integer' } }), (args, _exec, state) => {
      if (Object.keys(args).some(key => key !== 'name') || (Object.hasOwn(args, 'name') && !nameSchema.safeParse(args.name).success)) throw Error('INVALID_INPUT')
      return { cleared: state.runtime.clear(args.name) }
    })
}
