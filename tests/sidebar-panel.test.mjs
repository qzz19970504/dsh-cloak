import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const panelURL = new URL('../dsh/panel.js', import.meta.url)
const request = {
  sessionId: 'demo-session', requestId: 'demo-request', command: 'test -n "$DEMO_TOKEN" && printf OK',
  cwd: '/example', description: '离线验证 <img src=x onerror=x()>',
  missing: [{ name: 'DEMO_TOKEN', kind: 'env' }, { name: 'DEMO_KEY', kind: 'file' }],
  reused: ['DEMO_USER'], reusedUntil: {}, byteBudget: 1024, expiresAt: null,
}

async function render(details = request, props = {}) {
  assert.ok(existsSync(panelURL), 'build the standalone React sidebar panel')
  const { createCloakPanel } = await import(panelURL)
  const Panel = createCloakPanel(React)
  return renderToStaticMarkup(React.createElement(Panel, { request: details, ...props }))
}

test('the terminal follows DSH light and dark mode using local coding fonts', async () => {
  for (const theme of ['light', 'dark']) {
    const html = await render(request, { theme })
    for (const term of [`data-theme="${theme}"`, 'Ubuntu Mono', 'Noto Sans SC', 'JetBrains Mono', 'Cascadia Mono', 'Sarasa Mono SC', 'monospace', 'overflow:auto',
      '#232324', '#aab6ff', '#505bc3', '#303345', '#edf0ff', '#555861', '#c7cbd6']) {
      assert.ok(html.includes(term), term)
    }
    assert.doesNotMatch(html, /@font-face|data:font|CloakPixel|crispEdges|url\(/)
  }
})

test('compact and narrow layouts reserve space for the active field and wrap the duration group', async () => {
  const html = await render()
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1]
  assert.ok(css.includes('container-type:size'), 'the panel can respond to the available height')
  assert.ok(css.includes('@container (max-height:228px)'))
  assert.ok(css.includes('@container (max-width:240px)'))
  assert.ok(css.includes('grid-template-columns:1fr 1fr'))
  assert.ok(html.indexOf('class="cp-foot"') > html.indexOf('class="cp-body"'))
})

test('focus scroll is confined to the clipped edge of the panel body', async () => {
  const { cloakFieldDelta } = await import(panelURL)
  assert.equal(typeof cloakFieldDelta, 'function')
  const body = { top: 33, bottom: 126 }
  assert.equal(cloakFieldDelta(body, { top: 41, bottom: 103 }), 0, 'an already visible input stays still')
  assert.equal(cloakFieldDelta(body, { top: 102, bottom: 139 }), 17, 'show a clipped underline with a 4px margin')
  assert.equal(cloakFieldDelta(body, { top: 15, bottom: 55 }), -22, 'return to an earlier field')
  assert.equal(cloakFieldDelta(body, { top: 50, bottom: 205 }), 13, 'oversized textareas align at their start')
})

test('the shell prompt staggers its two words without delaying the controls or reduced-motion users', async () => {
  const html = await render()
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1]
  assert.ok(css.includes('prefers-reduced-motion:reduce'))
  assert.ok(css.includes('@keyframes cloak-word'))
  assert.ok(css.includes('animation-delay:'))
  assert.doesNotMatch(css, /(?:input|textarea|cp-box|cp-form)[^{}]*\{[^{}]*animation:/)
  assert.equal((html.match(/class="cp-word"/g) ?? []).length, 2)
})

test('the cursor pulses gently without ever disappearing and stays solid with reduced motion', async () => {
  const html = await render()
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1]
  const opacity = css.match(/@keyframes cloak-pulse\s*\{\s*50%\s*\{\s*opacity:([.\d]+)/)?.[1]
  assert.ok(Number(opacity) >= .5 && Number(opacity) < 1)
  assert.ok(css.includes('animation:cloak-pulse 1.45s ease-in-out infinite'))
  assert.match(css, /prefers-reduced-motion:reduce\)\{[^{}]*\.cp-caret[^{}]*\{animation:none/)
})

test('the focused empty password prompt leaves room for the block without shifting typed text', async () => {
  const html = await render()
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1]
  assert.ok(css.includes('input[type=password]:focus:placeholder-shown{padding-left:15px}'))
  assert.doesNotMatch(css, /::placeholder\{[^}]*text-indent/)
  assert.ok(css.includes('input:placeholder-shown+.cp-caret{left:0}'))
})

test('the question rail and keyboard footer preserve masked input and escape request text', async () => {
  const html = await render()
  assert.ok(!html.includes('role="timer"') && !html.includes('请求剩余时间'))
  for (const term of ['>cloak<', '>run<', 'DEMO_TOKEN', 'DEMO_KEY', 'DEMO_USER', '/example', 'printf OK', '离线验证 &lt;img', 'Enter', '提交', 'Esc', '取消', '切换期限', '显示 DEMO_TOKEN', '显示 DEMO_KEY', '请核对命令，脚本可读取和发送凭证。', '输入或粘贴密码', 'cp-caret', 'cp-eye']) {
    assert.ok(html.includes(term), term)
  }
  assert.equal(html.match(/>\?<\/span>/g)?.length, 2)
  assert.equal(html.match(/class="cp-reveal"/g)?.length, 2)
  assert.doesNotMatch(html, /<iframe|<img|<script|demo-request|demo-session|https?:\/\//i)
  assert.match(html, /type="password"/)
  assert.match(html, /<textarea [^>]*class="cp-mask"/)
  assert.doesNotMatch(readFileSync(panelURL, 'utf8'), /dangerouslySetInnerHTML|localStorage|sessionStorage|console\.|fetch\(/)
})

test('an active prompt has one named, non-submit position control in its header', async () => {
  for (const moveLabel of ['移到右侧', '移到上方']) {
    const props = { moveLabel, onMove() {} }
    const html = await render(request, props)
    const header = html.slice(html.indexOf('class="cp-head"'), html.indexOf('class="cp-form"'))
    assert.equal(header.match(/<button /g)?.length, 1)
    assert.match(header, /<button type="button"/)
    assert.ok(header.includes(`aria-label="${moveLabel}"`) && header.includes(`>${moveLabel}<`))
    for (const state of [{ submitted: true }, { leaving: true }, { reconnecting: true }]) {
      assert.ok(!(await render(null, { ...props, ...state })).includes(moveLabel))
    }
  }
})

test('the masked caret follows selection and horizontal scrolling without reading or copying a value', async () => {
  const { cloakCaretOffset } = await import(panelURL)
  assert.equal(typeof cloakCaretOffset, 'function')
  const node = { type: 'password', selectionStart: 0, selectionEnd: 0, scrollLeft: 0, get value() { throw Error('private') } }
  assert.equal(cloakCaretOffset(node), '0px')
  node.selectionStart = node.selectionEnd = 12
  node.scrollLeft = 21
  assert.equal(cloakCaretOffset(node), 'calc(12ch - 21px)')
  node.selectionStart = 7
  assert.equal(cloakCaretOffset(node), null, 'show native selection while a range is active')
  node.selectionStart = 12
  node.type = 'text'
  assert.equal(cloakCaretOffset(node), null, 'the revealed field keeps its native insertion point')
  node.type = 'textarea'
  assert.equal(cloakCaretOffset(node), null, 'multiline editing keeps the native insertion point')
})

test('submitted feedback discloses no form or request details, including during exit', async () => {
  for (const leaving of [false, true]) {
    for (const details of [null, request]) {
      const html = (await render(details, { submitted: true, leaving })).replace(/<style>[\s\S]*?<\/style>/, '')
      assert.ok(html.includes('role="status"'))
      assert.equal(html.replace(/<[^>]*>/g, '').trim(), '✓ 已提交')
      assert.doesNotMatch(html, /DEMO_|example|<input|<textarea|<button|<details|role="timer"/)
    }
  }
  assert.ok(!(await render(null, { leaving: true })).includes('已提交'))
})

for (const action of ['submit', 'cancel']) {
  test(`${action} resets both revealed fields before the callback, even when failure is batched`, async () => {
    const { answerCloakRequest } = await import(panelURL)
    assert.equal(typeof answerCloakRequest, 'function')
    for (const fail of [() => false, () => { throw Error('private-error') }, () => Promise.reject(Error('private-error'))]) {
      const values = { DEMO_TOKEN: 'fake-token', DEMO_KEY: 'fake\nfile' }
      const updates = []
      const controls = new Map(request.missing.map(({ name }) => [name, {
        node: { value: values[name] }, reveal: show => updates.push([name, show]),
      }]))
      const payload = action === 'submit' ? { values, reuse: false } : null
      let atCall
      const record = (method, body) => {
        atCall = { method, body, values: [...controls.values()].map(({ node }) => node.value), updates: [...updates] }
        return fail()
      }
      try {
        const ok = await answerCloakRequest(controls, payload, body => record('submit', body), () => record('cancel'))
        assert.equal(ok, false)
      } catch (error) { assert.equal(error.message, 'private-error') }
      assert.deepEqual(atCall, { method: action, body: payload ?? undefined, values: ['', ''],
        updates: [['DEMO_TOKEN', false], ['DEMO_KEY', false]] })
      assert.deepEqual(updates, atCall.updates, 'a failed answer must not restore visibility on retry')
    }
  })
}

test('single-use stays selected and only the reused credential shows remaining time', async () => {
  const expiresAt = Date.now() + 7 * 60_000
  const html = await render({ ...request, expiresAt, reusedUntil: { DEMO_USER: expiresAt } })
  assert.ok(!html.includes('role="timer"') && !html.includes('请求剩余时间'))
  for (const label of ['有效期', '仅本次', '15m', '1h', '会话', '>[<', '>]<', '剩余', '07:00']) assert.ok(html.includes(label), label)
  assert.doesNotMatch(html, /◉|○/)
  const radios = html.match(/<input [^>]*type="radio"[^>]*>/g)
  assert.equal(radios.length, 4)
  assert.equal(new Set(radios.map(input => input.match(/ name="([^"]+)"/)[1])).size, 1, 'native groups implement tab and arrow navigation')
  assert.ok(radios.every(input => !input.includes('tabindex')))
  assert.equal(radios.filter(input => input.includes('checked')).length, 1)
  assert.match(radios[0], /checked/)
})

test('script preview, zero remaining capacity, ended requests and idle sessions fail closed', async () => {
  const script = await render({ ...request, command: undefined, script_path: './demo.sh', byteBudget: 0 })
  assert.ok(script.includes('./demo.sh'))
  assert.ok(script.includes('容量'))
  assert.ok(script.match(/<button [^>]*class="cp-submit"[^>]*>/)?.[0].includes('disabled'))
  const expired = await render({ ...request, reusedUntil: { DEMO_USER: Date.now() - 1 } })
  assert.ok(expired.includes('过期'))
  for (const html of [expired, await render(null), await render(request, { leaving: true })]) {
    assert.doesNotMatch(html, /<input|<textarea|DEMO_TOKEN/)
  }
  assert.ok((await render(null, { reconnecting: true })).includes('重新连接'))
})

test('summary starts collapsed and expands to the complete command and working directory', async () => {
  const html = await render({ ...request, command: 'echo <b>\u202e\nprintf tail' })
  const details = html.match(/<details[^>]*>[\s\S]*?<\/details>/)?.[0]
  assert.ok(details, 'a keyboard-operable command disclosure is present')
  assert.doesNotMatch(details, /^<details[^>]* open/)
  const summary = details.match(/<summary[^>]*>(.*?)<\/summary>/)?.[1]
  assert.ok(summary?.includes('echo &lt;b&gt;\\u202e'))
  assert.doesNotMatch(summary, /printf tail|\/example/)
  assert.ok(details.includes('echo &lt;b&gt;\\u202e\nprintf tail'))
  assert.ok(details.includes('/example'))
  assert.ok((await render({ ...request, command: 'pwd' })).includes('<details'), 'short commands still disclose cwd')
})

test('only plain Enter on a single-line credential submits and Escape cancels inside the panel', async () => {
  const { cloakKeyAction } = await import(panelURL)
  assert.equal(typeof cloakKeyAction, 'function')
  const key = (key, target, extra = {}) => cloakKeyAction({ key, target, ...extra })
  const password = { tagName: 'INPUT', type: 'password' }
  assert.equal(key('Enter', password), 'submit')
  assert.equal(key('Enter', { tagName: 'INPUT', type: 'text' }), 'submit')
  for (const target of [password, { tagName: 'TEXTAREA' }, { tagName: 'SUMMARY' }, { tagName: 'BUTTON' }, { tagName: 'INPUT', type: 'radio' }]) {
    assert.equal(key('Escape', target), 'cancel')
    if (target !== password) assert.equal(key('Enter', target), undefined)
    for (const nativeKey of ['Tab', 'ArrowRight', 'ArrowLeft', ' ']) assert.equal(key(nativeKey, target), undefined)
  }
  for (const extra of [{ nativeEvent: { isComposing: true } }, { keyCode: 229 }, { nativeEvent: { keyCode: 229 } }, { isComposing: true },
    { repeat: true }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { defaultPrevented: true }]) {
    assert.equal(key('Enter', password, extra), undefined)
    assert.equal(key('Escape', password, extra), undefined)
  }
})

test('an idle composer can transfer focus but drafts and other controls keep focus', async () => {
  const { canFocusCredential } = await import(panelURL)
  assert.equal(typeof canFocusCredential, 'function')
  assert.equal(canFocusCredential({ tagName: 'BODY' }), true)
  assert.equal(canFocusCredential({ tagName: 'TEXTAREA', textLength: 0 }), true)
  assert.equal(canFocusCredential({ tagName: 'TEXTAREA', textLength: 4 }), false)
  assert.equal(canFocusCredential({ tagName: 'BUTTON' }), false)
  assert.equal(canFocusCredential({ isContentEditable: true, firstChild: null }), true)
  assert.equal(canFocusCredential({ isContentEditable: true, firstChild: { nodeType: 3, length: 4 } }), false)
  const html = await render()
  assert.ok(!html.includes('autofocus'), 'no unconditional focus theft')
  assert.ok(html.includes('先点击凭证框'))
})
