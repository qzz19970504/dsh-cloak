// Copied into the temporary bundle in place of its Host. No shell, cache or persistent writes.
import { SidebarBridge } from './bridge.js'

export const name = 'dsh-cloak'
export const inject = ['tools', 'connection', 'webServer']

export function apply(ctx) {
  const bridge = new SidebarBridge()
  ctx.connection.rpc.handle('/dsh-cloak', bridge.handle.bind(bridge))
  ctx.effect(() => () => bridge.close())
  ctx.tools.register({
    name: 'cloak_test_prompt', description: 'Test sidebar submission only, using fictional demo-123.',
    parameters: { type: 'object', properties: { multi: { type: 'boolean' } }, required: ['multi'], additionalProperties: false },
    output: {
      schema: { type: 'object', properties: { submitted: { type: 'boolean' } }, required: ['submitted'], additionalProperties: false },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute({ multi }, { agent, signal }) {
      const missing = multi
        ? [{ name: 'DEMO_API_KEY', kind: 'env' }, { name: 'DEMO_CERT', kind: 'file' }]
        : [{ name: 'TEST_PASSWORD', kind: 'env' }]
      const input = {
        description: multi ? '预览 · 检查示例密钥与证书' : '检查密码长度是否达到 8 位',
        command: multi ? 'test -n "$DEMO_API_KEY" && test -r "$DEMO_CERT"'
          : 'if [ "${#TEST_PASSWORD}" -ge 8 ]; then printf "合格\\n"; else printf "不合格\\n"; fi',
        cwd: './demo', secrets: missing,
      }
      const answer = await bridge.request(agent.id, { input, missing, signal }, () => !signal.aborted)
      return { submitted: answer !== null }
    },
  })
}
