// Manual browser fixture only. No shell command is run and no value is printed.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const build = resolve(process.env.CLOAK_FORM_BUILD ?? 'dist', 'prompt.js')
const { requestSecrets } = await import(pathToFileURL(build).href)

const missing = [{ name: 'DEMO_TOKEN', kind: 'env' }, { name: 'DEMO_KEY', kind: 'file' }]
const input = {
  description: '检查预发布环境的连接状态',
  command: 'bash scripts/check-connection.sh --env staging',
  cwd: process.cwd(),
  secrets: [{ name: 'DEMO_USER', kind: 'env' }, ...missing],
}
try {
  const answer = await requestSecrets({ input, missing, signal: new AbortController().signal }, async url => {
    console.log(url)
  })
  console.log(JSON.stringify({ status: answer ? 'submitted' : 'cancelled', count: answer?.values.length ?? 0 }))
} catch (error) {
  console.log(JSON.stringify({ status: error?.message === 'PROMPT_TIMEOUT' ? 'timeout' : 'failed', count: 0 }))
  process.exitCode = 1
}
