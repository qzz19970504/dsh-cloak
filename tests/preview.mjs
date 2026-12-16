// Manual browser fixture only. No shell command is run and no value is printed.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const build = resolve(process.env.CLOAK_FORM_BUILD ?? 'dist', 'prompt.js')
const { requestSecrets } = await import(pathToFileURL(build).href)

const single = process.argv.includes('--single')
const long = process.argv.includes('--long')
const missing = single ? [{ name: 'DEMO_API_KEY', kind: 'env' }]
  : [{ name: 'DEMO_TOKEN', kind: 'env' }, { name: 'DEMO_KEY', kind: 'file' }]
const input = {
  description: single ? '离线验证，请只填虚构值 demo-123' : '检查预发布环境的连接状态',
  command: long ? ('printf "offline preview"\n'.repeat(24) + '# ' + 'x'.repeat(100))
    : single ? 'test -n "$DEMO_API_KEY" && printf OK' : 'bash scripts/check-connection.sh --env staging',
  cwd: process.cwd(),
  secrets: single ? missing : [{ name: 'DEMO_USER', kind: 'env' }, ...missing],
}
try {
  const answer = await requestSecrets({
    input, missing, signal: new AbortController().signal,
    reusedUntil: single ? undefined : { DEMO_USER: Date.now() + 7 * 60_000 },
    byteBudget: 256 * 1024 - (single ? 0 : 32),
  }, async url => {
    console.log(url)
  })
  console.log(JSON.stringify({ status: answer ? 'submitted' : 'cancelled', count: answer?.values.length ?? 0 }))
} catch (error) {
  console.log(JSON.stringify({ status: error?.message === 'PROMPT_TIMEOUT' ? 'timeout' : 'failed', count: 0 }))
  process.exitCode = 1
}
