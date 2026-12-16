// Run under offline npx. The official login URL travels over an anonymous pipe to Playwright's CLI.
// It must not appear in an OS command line, an npm log, a config file, or test output.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, resolve } from 'node:path'
import { loginFrom } from './web.mjs'

async function open() {
  const entry = process.env.PATH.split(delimiter).map(p => resolve(p, '../@playwright/cli/package.json')).find(p => existsSync(p))
  if (!entry) throw Error('CLI_MISSING')
  const require = createRequire(entry)
  const { program, parseArgs } = require('playwright-core/lib/tools/cli-client/program')
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  const url = loginFrom(`dsh web: ${input}`)
  if (!url) throw Error('INVALID_ENTRY')
  await program({ args: parseArgs(['--session=cloak-side', '--json', 'open', url]) })
}

await open().catch(() => { process.exitCode = 1 })
