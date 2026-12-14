import assert from 'node:assert/strict'
import { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { test } from 'node:test'

// Substitute slow child processes only for the selected Windows operations.
// All timers, termination, directory creation, ACL cleanup and removal are real.
test('bounded Windows owner and ACL lookups clean up on timeout', { skip: process.platform !== 'win32', timeout: 15000 }, async t => {
  const { withFiles } = await import('../dist/files.js')
  const spawn = ChildProcess.prototype.spawn
  let firstOwner = true
  let file
  t.mock.method(ChildProcess.prototype, 'spawn', function (options) {
    const tool = basename(options.file).toLowerCase()
    if (tool === 'whoami.exe' && firstOwner) firstOwner = false
    else if (tool === 'icacls.exe' && basename(options.args[1]) === 'key-0' && !file) file = options.args[1]
    else return spawn.call(this, options)
    return spawn.call(this, { ...options, file: process.execPath, args: [process.execPath, '-e', 'setTimeout(()=>process.exit(2),5000)'] })
  })
  const prepare = () => withFiles([{ name: 'DUMMY_KEY', kind: 'file', value: 'fixture' }], async () => assert.fail('unexpected launch'))
  const results = await Promise.allSettled([prepare(), prepare()])
  assert.ok(file && !existsSync(dirname(file)), 'incomplete preparation left a private directory')
  for (const result of results) {
    assert.equal(result.status, 'rejected')
    assert.equal(result.reason.killed, true, 'the helper ran to completion instead of being terminated')
  }
})
