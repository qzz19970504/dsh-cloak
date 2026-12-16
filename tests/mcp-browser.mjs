// Use the real form server. Only replace launching a visible browser.
import { writeFile } from 'node:fs/promises'

const moduleUrl = file => new URL(file, process.argv[2])
const { serve } = await import(moduleUrl('mcp.js'))
const { Cloak } = await import(moduleUrl('cloak.js'))
const { requestSecrets } = await import(moduleUrl('prompt.js'))

async function open(url) {
  const { origin, hash } = new URL(url)
  const post = async (path, data = {}) => {
    const response = await fetch(origin + path, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', authorization: `Bearer ${hash.slice(1)}` },
      body: JSON.stringify(data),
    })
    if (!response.ok) throw new Error('Fixture request failed')
    return response.json()
  }
  const { description, missing, reused } = await post('/details')
  if (description === 'revoke') return writeFile('ready', JSON.stringify({ missing, reused }))
  if (description === 'SIGINT' || description === 'SIGTERM') {
    // Sending a real signal with process.kill on Windows forcefully kills the target.
    process.emit(description)
    return
  }
  if (description === 'wait') return writeFile('form-ready', '')
  if (description === 'cancel') {
    await post('/cancel')
    return
  }
  const values = Object.fromEntries(missing.map(({ name, kind }) => [name,
    kind === 'file' ? 'synthetic-key\nline-two\n' : 'synthetic-token$"42',
  ]))
  const reuse = ['15m', '1h'].includes(description) ? description : description === 'reuse'
  await post('/submit', { values, reuse })
}

const cloak = new Cloak(async request => {
  try {
    return await requestSecrets(request, open)
  } finally {
    if (['wait', 'revoke'].includes(request.input.description)) await writeFile('form-closed', '')
  }
})
await serve(cloak)
await writeFile('cache-after-close', JSON.stringify(cloak.list()))
