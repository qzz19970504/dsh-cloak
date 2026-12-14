import { readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const path = process.env.SAMPLE_KEY
const data = readFileSync(path)
const normalized = data.toString() === '-----BEGIN FAKE KEY-----\nnot-a-real-key-0987\n-----END FAKE KEY-----\n'
let restricted = (statSync(path).mode & 0o777) === 0o600
if (process.platform === 'win32') {
  const acl = execFileSync('icacls.exe', [path], { encoding: 'utf8' })
  restricted = /:\(R\)/.test(acl) && !acl.includes('(I)') && (acl.match(/:\(/g) ?? []).length === 1
}
console.log(JSON.stringify({ path, normalized, restricted }))
process.stdout.write(data)
process.stderr.write(data.toString('base64') + '|' + process.env.SAMPLE_TOKEN)
