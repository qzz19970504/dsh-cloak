import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const details = {
  sessionId: 'a', requestId: 'id-a', command: 'printf ok', cwd: '/example', description: 'demo task',
  missing: [{ name: 'DEMO_TOKEN', kind: 'env' }], reused: [], expiresAt: null,
}
const flush = () => new Promise(resolve => setImmediate(resolve))
const panelSlot = 'shell.overlay'
const cardSlot = 'conversation.session.panel.environment.row'
const inputSlot = 'conversation.input.overlay'
const dockSlot = 'conversation.input.dock'
const submission = { values: { DEMO_TOKEN: 'fake-value' }, reuse: '15m' }

test('the prompt aligns with the timeline card edges, not the full dock or composer', async () => {
  const { cloakPosition } = await import('../dsh/client.js')
  // Screen pixels from the two portrait references; the probes report CSS pixels.
  for (const [screen, start, end, barLeft, barRight] of [[1512, 58, 1443, 82, 1419], [1074, 77, 1040, 101, 1016]]) {
    const scale = 1.5
    const input = { left: start / scale, width: (end - start) / scale, top: 720 }
    const dock = { left: 0, width: screen / scale, top: 410, height: 254 }
    const rect = cloakPosition({ width: screen / scale, height: 900 }, { input, dock })
    assert.equal(Math.round(rect.left * scale), barLeft)
    assert.equal(Math.round((rect.left + rect.width) * scale), barRight)
    assert.equal(rect.top + rect.height, dock.top + dock.height - 8)
  }
})

test('the inset tracks a fractional composer even with a side card, without changing right placement', async () => {
  const { cloakPosition } = await import('../dsh/client.js')
  const viewport = { width: 1600, height: 855 }
  const card = { left: 1296, right: 1580, bottom: 610, width: 284, height: 484 }
  const input = { left: 384.25, top: 740, right: 1261, width: 876.75 }
  const dock = { ...input, top: 679, height: 0 }
  assert.deepEqual(cloakPosition(viewport, { card, input, dock }),
    { left: 400.25, top: 425, width: 844.75, height: 246 })
  assert.deepEqual(cloakPosition(viewport, { placement: 'right', card, input }),
    { left: 1288, top: 629, width: 300, height: 214 })
})

test('the panel uses its reserved row instead of covering previous dock entries', async () => {
  const { cloakPosition } = await import('../dsh/client.js')
  for (const height of [148, 210.75, 254]) {
    const dock = { left: 18, top: 355, width: 354, height, bottom: 355 + height }
    const rect = cloakPosition({ width: 390, height: 844 }, { dock })
    assert.equal(rect.left, 34)
    assert.equal(rect.width, 322)
    assert.equal(rect.top, dock.top)
    assert.equal(rect.top + rect.height, dock.bottom - 8)
  }
})

test('the right option also avoids the progress bar when the sidebar is folded', async () => {
  const { cloakPosition } = await import('../dsh/client.js')
  const dock = { left: 18, right: 372, width: 354, top: 510, height: 0 }
  const input = { left: 8, right: 382, width: 374, top: 568 }
  const rect = cloakPosition({ width: 390, height: 844 }, { placement: 'right', dock, input })
  assert.equal(rect.width, 300)
  assert.ok(rect.top + rect.height <= dock.top - 8)
})

test('the progress row falls back to the composer, then the visible viewport', async () => {
  const { cloakPosition } = await import('../dsh/client.js')
  assert.equal(typeof cloakPosition, 'function')
  const viewport = { width: 400, height: 730 }
  const input = { left: 16, top: 510, width: 368 }
  for (const dock of [undefined, { width: 0, left: 0, top: 0 }]) {
    const rect = cloakPosition(viewport, { dock, input })
    assert.equal(rect.left, 32)
    assert.equal(rect.width, 336)
    assert.equal(rect.top + rect.height, 502)
  }
  const rect = cloakPosition(viewport, {})
  assert.equal(rect.left * 2 + rect.width, viewport.width)
  assert.ok(rect.top >= 0 && rect.top + rect.height <= viewport.height)
})

test('the progress row fits zoom, keyboard offsets and a short space above the bar', async () => {
  const { cloakPosition } = await import('../dsh/client.js')
  assert.equal(typeof cloakPosition, 'function')
  const viewport = { width: 320, height: 284, offsetTop: 393, offsetLeft: 38 }
  for (const top of [550, 760, 391]) {
    const rect = cloakPosition(viewport, { dock: { left: 12, top, width: 510 } })
    assert.ok(rect.width >= 290 && rect.left >= 38 && rect.left + rect.width <= 358)
    assert.ok(rect.height >= 130 && rect.top >= 393 && rect.top + rect.height <= 677)
    if (top === 550) assert.equal(rect.top + rect.height, 542)
  }
})

test('the dock follows both card edges on wide screens and at fractional zoom', async () => {
  const { cloakDock } = await import('../dsh/client.js')
  for (const [width, outer, inset] of [[1920, 360, 15], [1731.5, 331.75, 12.25], [1620, 305.5, 8]]) {
    const right = width - inset
    const probe = { left: right - outer + 8, right: right - 8, width: outer - 16, bottom: 610, height: 484 }
    const rect = cloakDock({ width, height: 855 }, probe, { right: right - outer - 18, top: 730 })
    assert.equal(rect.width, outer)
    assert.equal(rect.left, right - outer)
    assert.equal(rect.left + rect.width, right)
    assert.equal(rect.top, 617 + 12)
    assert.equal(rect.top + rect.height, 855 - 12)
  }
})

test('dock follows the environment card and stays clear of the composer as the card grows', async () => {
  const { cloakDock } = await import('../dsh/client.js')
  assert.equal(typeof cloakDock, 'function')
  const viewport = { width: 1600, height: 855 }
  const card = { left: 1296, right: 1580, bottom: 610, width: 284, height: 484 }
  const input = { right: 1267, top: 733, width: 675, height: 0 }
  assert.deepEqual(cloakDock(viewport, card, input), { left: 1288, top: 629, width: 300, height: 214 })
  const small = cloakDock(viewport, { ...card, bottom: 644 }, input)
  assert.ok(small.top >= 651 + 12 && small.left > input.right)
  assert.ok(small.height >= 160 && small.height + small.top <= 843)
  const tall = cloakDock(viewport, { ...card, bottom: 743 }, input)
  assert.ok(tall.left + tall.width <= 1288 - 12 || tall.top >= 750 + 12)
})

test('DSH 0.3 environment probe sees the inner box, and a zero-height input probe marks the composer top', async () => {
  const { cloakDock } = await import('../dsh/client.js')
  const viewport = { width: 1600, height: 855 }
  const card = { left: 1293, right: 1577, width: 284, height: 62, bottom: 156 }
  const input = { right: 1261, top: 725, width: 876.8, height: 0 }
  assert.deepEqual(cloakDock(viewport, card, input), { left: 1285, top: 597, width: 300, height: 246 })
  const folded = cloakDock({ width: 1270, height: 855 }, { ...card, width: 0, height: 0 }, input)
  assert.equal(folded.top + folded.height, 713)
})

test('a folded or missing card falls back to a viewport-bounded panel on narrow screens', async () => {
  const { cloakDock } = await import('../dsh/client.js')
  assert.equal(typeof cloakDock, 'function')
  const input = { right: 350, top: 501 }
  const mobile = cloakDock({ width: 375, height: 700 }, null, input)
  assert.ok(mobile.top + mobile.height <= input.top - 12)
  for (const width of [250, 375, 1280]) {
    for (const height of [155, 700]) {
      const rect = cloakDock({ width, height })
      assert.ok(rect.top >= 0 && rect.left >= 0)
      assert.ok(rect.width > 0 && rect.height > 0)
      assert.ok(rect.width + rect.left <= width && rect.height + rect.top <= height)
    }
  }
})

test('a narrow overlay uses the available gap between the environment and composer', async () => {
  const { cloakDock } = await import('../dsh/client.js')
  const viewport = { width: 375, height: 700 }
  const card = { left: 75, right: 339, width: 264, height: 174, bottom: 284 }
  const input = { right: 350, top: 501, width: 326, height: 0 }
  const rect = cloakDock(viewport, card, input)
  assert.ok(rect.top >= 291 + 12)
  assert.ok(rect.top + rect.height <= 501 - 12)
  assert.ok(rect.height >= 160)
  // If the gap vanishes on a phone the form must stay usable below the card.
  const compact = cloakDock(viewport, { ...card, bottom: 480 }, input)
  assert.ok(compact.top >= 487 + 12 && compact.top + compact.height <= 700)
})

test('a narrow card cannot assume a free gutter, and short windows can scroll above the input', async () => {
  const { cloakDock } = await import('../dsh/client.js')
  const card = { left: 1028, right: 1260, width: 232, height: 70, bottom: 156 }
  const desktop = cloakDock({ width: 1280, height: 720 }, card, { right: 1000, top: 600 })
  assert.ok(desktop.top >= 163 + 12 && desktop.top + desktop.height <= 600 - 12)
  const phone = cloakDock({ width: 375, height: 360 }, null, { right: 350, top: 160 })
  assert.equal(phone.top, 12)
  assert.equal(phone.height, 136)
})

test('an offset visual viewport keeps the panel above the keyboard and in view', async () => {
  const { cloakDock } = await import('../dsh/client.js')
  const viewport = { width: 320, height: 284, offsetTop: 393, offsetLeft: 38 }
  const rect = cloakDock(viewport, null, { right: 320, top: 670 })
  assert.ok(rect.left >= viewport.offsetLeft && rect.top >= viewport.offsetTop)
  assert.ok(rect.left + rect.width <= 358 && rect.top + rect.height <= 658)
})

test('theme hooks are available for the lifetime of the registered client', async () => {
  const { createCloakClient } = await import('../dsh/client.js')
  assert.ok(createCloakClient(React).inject.includes('theme'))
})

async function fixture(t) {
  assert.ok(existsSync('dsh/client.js'), 'create the native client registration')
  const { createCloakClient } = await import('../dsh/client.js')
  const calls = [], slots = new Map(), entries = new Map(), listeners = new Set()
  const watches = [], badges = new Map()
  let session = 'a', cleanup, props
  function Panel(p) { props = p; return React.createElement('div', null, p.request?.description) }
  const ctx = {
    theme: {},
    uiSession: { registerPendingInteraction(precedence) {
      return (interaction, delegate) => {
        assert.ok(precedence(interaction) < 0, 'built-in approval, question and plan review take precedence')
        assert.equal(typeof delegate, 'function')
        assert.ok(!badges.has(interaction.sessionId))
        badges.set(interaction.sessionId, interaction)
        return () => badges.delete(interaction.sessionId)
      }
    } },
    locale: {
      register(ns, dicts) { this.dicts = dicts; return () => { this.dicts = null } },
      bind() { return key => this.dicts.zh[key] },
    },
    connection: { rpc: { call(channel, method, params, signal) {
      assert.equal(channel, '/dsh-cloak')
      const wait = Promise.withResolvers()
      const requests = method === 'waiting' ? watches : calls
      requests.push({ method, params, signal, finish: value => wait.resolve({ ok: true, value }), fail: () => wait.reject(Error('private-error')) })
      return wait.promise
    } } },
    sidebarRight: {
      mounted: { getSnapshot: () => session, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } },
    },
    slots: {
      inject(key, register) { assert.ok([panelSlot, cardSlot, inputSlot, dockSlot].includes(key)); return register() },
      register(entry, component) {
        assert.equal(entry.id, 'dsh-cloak')
        entries.set(entry.name, entry)
        slots.set(entry.name, component)
        return () => slots.delete(entry.name)
      },
    },
    effect(setup) { cleanup = setup() },
  }
  const plugin = createCloakClient(React, Panel)
  for (const name of plugin.inject) assert.ok(name in ctx, name)
  plugin.apply(ctx)
  const dispose = () => { cleanup?.(); cleanup = null }
  t.after(dispose)
  const markup = (name = panelSlot, id = session, colorScheme = 'dark') => {
    props = undefined
    return renderToStaticMarkup(React.createElement(slots.get(name), {
      ...(name === panelSlot ? {} : { sessionId: id, presentation: 'docked' }),
      useTheme: select => select({ active: { colorScheme } }),
    }))
  }
  return {
    calls, watches, badges, slots, entries, dispose, markup,
    select(id) { session = id; listeners.forEach(f => f()) },
    render(theme) { markup(panelSlot, session, theme); return props },
    disposed() { return !slots.size && !listeners.size && !ctx.locale.dicts },
  }
}

test('native waiting badges stay with background sessions, without sharing form data or taking over the composer', async t => {
  const f = await fixture(t)
  assert.equal(f.watches.length, 1)
  const a = { sessionId: 'a', key: 'first' }, b = { sessionId: 'b', key: 'second' }
  f.watches[0].finish({ revision: '1', sessions: [a, b] })
  f.calls[0].finish(details)
  await flush()
  assert.deepEqual([...f.badges.values()], [a, b].map(({ sessionId, key }) => ({ kind: 'question', sessionId, key: 'dsh-cloak:' + key })))
  assert.deepEqual(f.watches[1].params, { after: '1', waitMs: 10000 })
  const first = f.badges.get('a')
  f.render().onMove()
  f.select('c')
  assert.equal(f.render(), undefined)
  assert.equal(f.watches[1].signal.aborted, false)
  assert.equal(f.calls.at(-1).params.sessionId, 'c')
  f.watches[1].finish({ revision: '2', sessions: [a] })
  await flush()
  assert.equal(f.badges.get('a'), first)
  assert.equal(f.badges.has('b'), false)
  f.watches[2].finish({ revision: '3', sessions: [{ sessionId: 'a', key: 'replacement' }] })
  await flush()
  assert.notEqual(f.badges.get('a').key, first.key)
  f.watches[3].finish({ revision: '4', sessions: [] })
  await flush()
  assert.equal(f.badges.size, 0)
})

test('native waiting badges resync after disconnect and ignore late responses after unload', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = await fixture(t)
  assert.equal(f.watches.length, 1)
  const snapshot = { revision: '1', sessions: [{ sessionId: 'b', key: 'waiting' }] }
  f.watches[0].finish(snapshot)
  await flush()
  assert.equal(f.badges.size, 1)
  f.watches[1].fail()
  await flush()
  assert.equal(f.badges.size, 0)
  t.mock.timers.tick(1200)
  assert.equal(f.watches[2].params.after, null)
  f.watches[2].finish(snapshot)
  await flush()
  assert.equal(f.badges.size, 1)
  f.dispose()
  assert.ok(f.watches[3].signal.aborted)
  f.watches[3].finish({ ...snapshot, revision: '2' })
  await flush()
  assert.equal(f.badges.size, 0)
  assert.equal(f.calls.length, 1, 'indicator cleanup never answers or cancels a prompt')
})

test('only the active request mounts a themed overlay and non-interactive layout probes', async t => {
  const f = await fixture(t)
  assert.deepEqual(new Set(f.slots.keys()), new Set([panelSlot, cardSlot, inputSlot, dockSlot]))
  assert.equal(f.entries.get(dockSlot).order, 19, 'immediately before timeline at order 20')
  for (const name of f.slots.keys()) assert.equal(f.markup(name), '')
  f.calls[0].finish(details)
  await flush()
  for (const name of [cardSlot, inputSlot, dockSlot]) {
    assert.equal(f.markup(name, 'b'), '')
    assert.match(f.markup(name), /pointer-events:none/)
    assert.doesNotMatch(f.markup(name), /demo task|DEMO_TOKEN/)
  }
  assert.match(f.markup(dockSlot), /width:100%/)
  assert.match(f.markup(dockSlot), /height:min\(254px, 40dvh\)/)
  assert.doesNotMatch(f.markup(dockSlot), /position:absolute/)
  assert.equal(f.render().theme, 'dark')
  assert.equal(f.render('light').theme, 'light')
  const markup = f.markup()
  assert.match(markup, /220ms/)
  assert.match(markup, /prefers-reduced-motion/)
  assert.match(markup, /translateY\(/)
  assert.match(markup, /translateX\(/)
})

test('switching position keeps the same active request, without starting an RPC or resetting its expiry', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  const request = { ...details, expiresAt: Date.now() + 1000 }
  f.calls[0].finish(request)
  await flush()
  const first = f.render()
  assert.equal(first.moveLabel, '移到右侧')
  assert.match(f.markup(), /data-placement="above"/)
  t.mock.timers.tick(900)
  first.onMove()
  assert.match(f.markup(), /data-placement="right"/)
  assert.match(f.markup(dockSlot), /height:0/)
  assert.equal(f.render().moveLabel, '移到上方')
  assert.equal(f.render().request, request)
  f.render().onMove()
  assert.match(f.markup(), /data-placement="above"/)
  assert.equal(f.render().request, request)
  assert.equal(f.calls.length, 2)
  t.mock.timers.tick(100)
  assert.equal(f.render().leaving, true)
})

test('session changes abort old polls, reject stale replies, and dispose registrations', async t => {
  const f = await fixture(t)
  assert.equal(f.calls[0].method, 'pending')
  assert.deepEqual(f.calls[0].params, { sessionId: 'a', after: null, waitMs: 10000 })
  f.select('b')
  assert.ok(f.calls[0].signal.aborted)
  f.calls[0].finish(details)
  await flush()
  assert.equal(f.render(), undefined)
  f.calls[1].finish({ ...details, sessionId: 'b', requestId: 'id-b' })
  await flush()
  assert.equal(f.render().request.sessionId, 'b')
  assert.equal(f.markup(cardSlot, 'a'), '')
  const old = f.render()
  f.select(undefined)
  assert.equal(f.markup(), '')
  assert.equal(await old.onCancel(), false)
  assert.equal(f.calls.filter(call => call.method === 'cancel').length, 0)
  f.dispose()
  assert.ok(f.disposed())
})

test('switching sessions aborts a pending answer and invalidates the old callbacks even on return', async t => {
  const f = await fixture(t)
  f.calls[0].finish(details)
  await flush()
  const old = f.render()
  const answer = old.onCancel()
  const cancel = f.calls.at(-1)
  f.select('b')
  f.select('a')
  assert.ok(cancel.signal.aborted)
  f.calls.at(-1).finish({ ...details })
  cancel.finish({ ok: true })
  assert.equal(await answer, false)
  assert.equal(await old.onCancel(), false)
  assert.equal(f.render().request.requestId, details.requestId)
})

test('an old pending reply cannot reopen the panel after a successful response', async t => {
  const f = await fixture(t)
  f.calls[0].finish(details)
  await flush()
  const answer = f.render().onCancel()
  f.calls.at(-1).finish({ ok: true })
  await answer
  f.calls[1].finish(details)
  await flush()
  assert.ok(!f.render()?.request)
  assert.equal(f.calls.at(-1).params.after, null)
})

test('a local deadline drops the active form even before a blocked poll finishes', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  f.calls[0].finish({ ...details, expiresAt: Date.now() + 80 })
  await flush()
  const old = f.render()
  assert.ok(old.request)
  t.mock.timers.tick(80)
  assert.equal(f.render()?.request, null)
  assert.equal(await old.onCancel(), false)
  assert.equal(f.calls.length, 2)
})

test('a disconnect clears the form immediately and does not expose errors or idle UI', async t => {
  const f = await fixture(t)
  assert.equal(f.markup(), '')
  f.calls[0].finish(details)
  await flush()
  const old = f.render()
  f.calls[1].fail()
  await flush()
  assert.equal(f.render()?.request, null)
  assert.equal(f.render()?.reconnecting, true)
  assert.doesNotMatch(f.markup(), /private-error|demo task/)
  assert.equal(await old.onCancel(), false)
  f.select('b')
  assert.equal(f.markup(), '')
  f.calls.at(-1).fail()
  await flush()
  assert.equal(f.markup(), '')
})

test('continued connection failures cannot extend a disconnected request past its deadline', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  f.calls[0].finish({ ...details, expiresAt: Date.now() + 3000 })
  await flush()
  for (let i = 0; i < 3; i++) {
    f.calls.at(-1).fail()
    await flush()
    assert.equal(f.render().reconnecting, true)
    t.mock.timers.tick(i < 2 ? 1200 : 600)
  }
  assert.equal(f.markup(), '')
  t.mock.timers.tick(600)
  f.calls.at(-1).finish({ ...details, requestId: 'new' })
  await flush()
  assert.equal(f.render().request.requestId, 'new')
})

test('reconnecting to a new request cancels the disconnected request deadline', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  f.calls[0].finish({ ...details, expiresAt: Date.now() + 1600 })
  await flush()
  f.calls[1].fail()
  await flush()
  t.mock.timers.tick(1200)
  f.calls.at(-1).finish({ ...details, requestId: 'replacement' })
  await flush()
  t.mock.timers.tick(400)
  assert.equal(f.render().request.requestId, 'replacement')
})

for (const method of ['submit', 'cancel']) {
  test('after an hour of input, ' + method + ' clears the form before a non-interactive slide-out', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
    const f = await fixture(t)
    f.calls[0].finish(details)
    await flush()
    t.mock.timers.tick(3_600_000)
    assert.equal(f.render()?.request, details)
    assert.equal(f.calls[1].params.after, details.requestId)
    const panel = f.render()
    const answer = method === 'submit' ? panel.onSubmit(submission) : panel.onCancel()
    const last = f.calls.at(-1)
    assert.equal(last.method, method)
    assert.deepEqual(last.params, { sessionId: 'a', requestId: 'id-a', ...(method === 'submit' && submission) })
    assert.equal(await panel.onCancel(), false)
    assert.ok(!f.markup().includes('fake-value'))
    last.finish({ ok: true })
    assert.equal(await answer, true)
    assert.equal(f.calls.length, 3)
    if (method === 'submit') {
      assert.equal(f.render().submitted, true)
      assert.equal(f.render().request, null)
      assert.doesNotMatch(f.markup(), /demo task|fake-value|aria-hidden="true"/)
      assert.equal(await f.render().onSubmit(submission), false)
      f.calls[1].finish(null)
      await flush()
      f.calls.at(-1).finish(null)
      await flush()
      t.mock.timers.tick(399)
      assert.equal(f.render().submitted, true)
      assert.ok(!f.render().leaving)
      t.mock.timers.tick(1)
    }
    assert.equal(f.render().leaving, true)
    assert.equal(Boolean(f.render().submitted), method === 'submit')
    assert.equal(f.render().request, null)
    assert.match(f.markup(), /aria-hidden="true"/)
    assert.equal(await panel.onCancel(), false)
    t.mock.timers.tick(219)
    assert.equal(f.render().leaving, true)
    t.mock.timers.tick(1)
    assert.equal(f.markup(), '')
  })
}

test('a pending close before the submit reply waits for confirmation while polling for the next request', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  f.calls[0].finish(details)
  await flush()
  const answer = f.render().onSubmit(submission)
  const rpc = f.calls.at(-1)
  f.calls[1].finish(null)
  await flush()
  assert.equal(f.calls.at(-1).params.after, null)
  t.mock.timers.tick(500)
  assert.ok(!f.render()?.submitted && !f.render()?.leaving)
  rpc.finish({ ok: true })
  assert.equal(await answer, true)
  assert.equal(f.render().submitted, true)
  assert.equal(f.render().request, null)
  t.mock.timers.tick(400)
  assert.equal(f.render().leaving, true)
  t.mock.timers.tick(220)
  assert.equal(f.markup(), '')
})

for (const reason of ['failure', 'disconnect', 'timeout', 'new request', 'session change']) {
  test('an unconfirmed submit never reports success after ' + reason, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
    const f = await fixture(t)
    f.calls[0].finish({ ...details, expiresAt: Date.now() + 2000 })
    await flush()
    const answer = f.render().onSubmit(submission)
    const rpc = f.calls.at(-1)
    f.calls[1].finish(null)
    await flush()
    if (reason === 'timeout') t.mock.timers.tick(2000)
    if (reason === 'disconnect') f.calls.at(-1).fail()
    if (reason === 'new request') f.calls.at(-1).finish({ ...details, requestId: 'next' })
    if (reason === 'session change') f.select('b')
    await flush()
    rpc.finish({ ok: reason !== 'failure' })
    assert.equal(await answer, false)
    assert.ok(!f.render()?.submitted)
    if (reason === 'new request') assert.equal(f.render().request.requestId, 'next')
    if (reason === 'failure' || reason === 'timeout') assert.equal(f.render().leaving, true)
    if (reason === 'disconnect') assert.equal(f.render().reconnecting, true)
    if (reason === 'session change') assert.equal(f.markup(), '')
  })
}

test('a new prompt or session takes precedence over the success message and its exit timer', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  f.calls[0].finish(details)
  await flush()
  const answer = f.render().onSubmit(submission)
  f.calls.at(-1).finish({ ok: true })
  assert.equal(await answer, true)
  assert.equal(f.render().submitted, true)
  f.calls[1].finish(null)
  await flush()
  f.calls.at(-1).finish({ ...details, requestId: 'next' })
  await flush()
  t.mock.timers.tick(620)
  assert.equal(f.render().request.requestId, 'next')
  const second = f.render().onSubmit(submission)
  f.calls.at(-1).finish({ ok: true })
  assert.equal(await second, true)
  f.select('b')
  assert.equal(f.markup(), '')
  f.calls.at(-1).finish({ ...details, sessionId: 'b', requestId: 'id-b' })
  await flush()
  t.mock.timers.tick(620)
  assert.equal(f.render().request.requestId, 'id-b')
})

test('the outstanding poll may deliver the next prompt directly after a submit acknowledgement', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  f.calls[0].finish(details)
  await flush()
  const answer = f.render().onSubmit(submission)
  f.calls.at(-1).finish({ ok: true })
  assert.equal(await answer, true)
  f.calls[1].finish({ ...details, requestId: 'immediate-next' })
  await flush()
  assert.equal(f.render()?.request?.requestId, 'immediate-next')
  assert.equal(f.calls.at(-1).params.after, 'immediate-next')
  t.mock.timers.tick(620)
  assert.equal(f.render()?.request?.requestId, 'immediate-next')
})

test('a superseding request cancels the previous exit timer, and failed responses allow retry', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = await fixture(t)
  f.calls[0].finish(details)
  await flush()
  const answer = f.render().onCancel()
  f.calls.at(-1).finish({ ok: false })
  assert.equal(await answer, false)
  const retry = f.render().onCancel()
  f.calls.at(-1).finish({ ok: true })
  assert.equal(await retry, true)
  f.calls[1].finish(null)
  await flush()
  f.calls.at(-1).finish({ ...details, requestId: 'next' })
  await flush()
  t.mock.timers.tick(260)
  assert.equal(f.render().request.requestId, 'next')
  f.calls.at(-1).finish(null)
  await flush()
  assert.equal(f.render().leaving, true)
  f.select('b')
  assert.equal(f.markup(), '')
})

test('generated bundle is self-contained, includes licenses and registers the correct Client module', async t => {
  assert.ok(existsSync('dsh/build.mjs'), 'create DSH bundle builder')
  const { build } = await import('../dsh/build.mjs')
  const root = mkdtempSync(join(tmpdir(), 'cloak-bundle-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  await build(root)
  const read = name => readFileSync(join(root, name), 'utf8')
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, 'dsh-cloak')
  assert.ok(pkg.engines.dsh.includes('0.3.0-rc.2'))
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session'))
  assert.ok(read(pkg.dsh.bundle.patch).includes(pkg.name))
  assert.match(read(pkg.exports['./icon']), /<svg/)
  for (const locale of ['zh', 'en']) assert.ok(JSON.parse(read('locale/' + locale + '.json')).meta.description)
  assert.ok(!existsSync(join(root, 'fonts')))
  assert.ok(!existsSync(join(root, 'vendor/zod/v4/mini')))
  assert.match(read('vendor/zod/LICENSE'), /MIT License/)
  const module = await import(pathToFileURL(join(root, pkg.exports['.'])))
  assert.equal(typeof module.apply, 'function')
  let entry
  const source = read(pkg.exports['./client'])
  assert.doesNotMatch(source, /data:font|@font-face/)
  assert.ok(source.includes(panelSlot))
  assert.ok(!source.includes('sidebar.right.pane.tab'))
  runInNewContext(source, { window: { __ModuleLoader__: { load: plugin => { entry = plugin } } } })
  assert.equal(entry.id, pkg.name)
  const client = entry.factory(name => { assert.equal(name, 'react'); return React })
  assert.equal(typeof client.apply, 'function')
})
