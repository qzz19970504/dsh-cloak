import { once } from 'node:events'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError,
  type CallToolResult, ToolSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod/v4'
import { nameSchema, runSchema, type Cloak } from './cloak.js'

const listSchema = z.strictObject({})
const clearSchema = z.strictObject({ name: nameSchema.optional() })
const resultSchema = z.strictObject({ exit_code: z.int(), stdout: z.string(), stderr: z.string() })

function objectSchema(schema: z.ZodObject, io: 'input' | 'output' = 'input') {
  const { type, properties, required, additionalProperties } = z.toJSONSchema(schema, { io })
  return ToolSchema.shape.inputSchema.parse({ type, properties, required, additionalProperties })
}

const tools = [
  {
    name: 'cloak_run',
    description: 'Run local Bash with credentials supplied privately by the user. Provide exactly one of command or script_path. List secret names only. Use "$NAME" for the env value (default) or the temporary file path (kind file). Never pass secret values in arguments. Check exit_code.',
    inputSchema: { ...objectSchema(runSchema), oneOf: [{ required: ['command'] }, { required: ['script_path'] }] },
    outputSchema: objectSchema(resultSchema, 'output'),
  },
  {
    name: 'cloak_list', description: 'List reusable credential names and kinds in this server process.',
    inputSchema: objectSchema(listSchema), annotations: { readOnlyHint: true },
  },
  {
    name: 'cloak_clear', description: 'Forget a reusable credential by name. Omit name to forget all.',
    inputSchema: objectSchema(clearSchema),
  },
]

const safeErrors = new Set([
  'INVALID_INPUT', 'INVALID_CREDENTIAL', 'KIND_MISMATCH', 'BUSY', 'CANCELLED',
  'PROMPT_TIMEOUT', 'BROWSER_OPEN_FAILED', 'PROMPT_UNAVAILABLE', 'SHELL_UNAVAILABLE',
  'RUN_FAILED', 'FILE_ERROR',
])

function json(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] }
}

// Keep validation errors, exception details and undeclared result fields off the wire.
async function call(cloak: Cloak, name: string, args: unknown, signal: AbortSignal): Promise<CallToolResult> {
  try {
    if (signal.aborted) throw Error('CANCELLED')
    if (name === 'cloak_run') {
      const result = resultSchema.parse(await cloak.run(args, signal))
      return { ...json(result), structuredContent: result }
    }
    if (name === 'cloak_list' && listSchema.safeParse(args).success) {
      return json(cloak.list().map(({ name, kind }) => ({ name, kind })))
    }
    if (name === 'cloak_clear') {
      const parsed = clearSchema.safeParse(args)
      if (parsed.success) return json({ cleared: cloak.clear(parsed.data.name) })
    }
    throw Error('INVALID_INPUT')
  } catch (error) {
    const text = error instanceof Error && safeErrors.has(error.message) ? error.message : 'RUN_FAILED'
    return { isError: true, content: [{ type: 'text', text }] }
  }
}

export async function serve(cloak: Cloak): Promise<void> {
  const server = new Server({ name: 'cloak-mcp', version: '0.1.0' }, { capabilities: { tools: {} } })
  const shutdown = new AbortController()
  const stop = () => shutdown.abort()
  const stopped = once(shutdown.signal, 'abort')
  const pending = new Set<Promise<CallToolResult>>()
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    if (!tools.some(tool => tool.name === params.name)) throw new McpError(ErrorCode.InvalidParams, 'UNKNOWN_TOOL')
    if (params.task) throw new McpError(ErrorCode.InvalidParams, 'INVALID_INPUT')
    const task = call(cloak, params.name, params.arguments ?? {}, AbortSignal.any([signal, shutdown.signal]))
    pending.add(task)
    try {
      return await task
    } finally {
      pending.delete(task)
    }
  })

  // StdioServerTransport does not observe EOF. Wait for file cleanup even after cancellation.
  server.onclose = stop
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  process.stdin.on('end', stop)
  process.stdin.on('close', stop)
  process.stdin.on('error', stop)
  process.stdout.on('error', stop)
  try {
    await server.connect(new StdioServerTransport())
    await stopped
  } finally {
    stop()
    await Promise.allSettled([server.close(), ...pending])
    cloak.clear()
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    process.stdin.off('end', stop)
    process.stdin.off('close', stop)
    process.stdin.off('error', stop)
    process.stdout.off('error', stop)
  }
}
