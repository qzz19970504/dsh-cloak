// Isolated DSH Web smoke test. No model, no new commands, no access to stored credentials.
import { randomUUID } from 'node:crypto'

export const name = 'cloak-local-check'
export const inject = ['tools', 'loader', 'webApp']
let started = false

export function apply(ctx) {
  if (started) return
  started = true
  const demo = process.env.CLOAK_DEMO_ONCE === '1'
  const stop = new AbortController()
  ctx.effect(() => () => stop.abort())

  async function call(tool, args = {}) {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(tool === 'run' ? 330_000 : 15_000)])
    const name = `mcp__cloak__cloak_${tool}`
    const { results } = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: randomUUID(), name, arguments: JSON.stringify(args) }], signal,
    })
    const result = results[0]?.result
    if (result?.isError) {
      const message = result.error?.message ?? result.content?.[0]?.text
      if (/^(?:Error: )?CANCELLED$/.test(message)) throw Error('CANCELLED')
      if (/^(?:Error: )?(?:PROMPT_TIMEOUT|TIMEOUT)$/.test(message)) throw Error('TIMEOUT')
      throw Error('FAILED')
    }
    if (result?.isError !== false || result.content.length !== 1 || result.content[0].type !== 'text') throw Error('FAILED')
    return JSON.parse(result.content[0].text)
  }
  async function empty() {
    const list = await call('list')
    return Array.isArray(list) && list.length === 0
  }
  async function verify() {
    await ctx.loader.await()
    if (stop.signal.aborted) return
    const url = new URL(ctx.webApp.getAdvertisedUrl())
    if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw Error('LOCAL_ONLY')
    if (!await empty()) throw Error('FAILED')
    console.log(`CLOAK_DSH_LIST_OK ${url.origin}`)
    if (!demo || stop.signal.aborted) return
    let status = 'FAILED'
    try {
      const result = await call('run', {
        command: 'test -n "$DEMO_API_KEY" && printf OK',
        description: '只填虚构值 demo-123，离线验证，不要填真 Key',
        secrets: [{ name: 'DEMO_API_KEY', kind: 'env' }], timeoutMs: 5000,
      })
      if (result.exit_code === 0 && result.stdout === 'OK' && result.stderr === '') status = 'OK'
    } catch (err) {
      if (err?.message === 'CANCELLED') status = 'CANCELLED'
      if (err?.message === 'TIMEOUT') status = 'TIMEOUT'
    } finally {
      try {
        await call('clear', { name: 'DEMO_API_KEY' })
        if (!await empty()) status = 'CLEANUP_FAILED'
      } catch { status = 'CLEANUP_FAILED' }
    }
    if (!stop.signal.aborted) console.log(`CLOAK_DSH_DEMO_${status}`)
  }
  // Awaiting the probe from apply() would block the loader that the probe waits on.
  void verify().catch(() => { if (!stop.signal.aborted) console.log('CLOAK_DSH_LIST_FAILED') })
}
