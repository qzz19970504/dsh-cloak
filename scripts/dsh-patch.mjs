// Generate an overlay for this copy of Cloak. Nothing is installed or persisted by this script.
import { resolve } from 'node:path'

const cwd = resolve(import.meta.dirname, '..')
const config = {
  serverName: 'cloak', transport: 'stdio',
  command: process.execPath, args: [resolve(cwd, 'dist/index.js')], cwd,
  toolCallTimeoutMs: 330_000, startupTimeoutMs: 30_000, failOnStartupError: true,
}
const row = { id: 'mcp-cloak', name: '@deepseek-ai/dsh-mcp-client', config }
process.stdout.write(JSON.stringify([{ insert: [row] }], null, 2) + '\n')
