// Let the first field receive a paste from an idle editor. Check node lengths only,
// without copying draft text or changing the selection when a draft exists.
export function canFocusCredential(active) {
  if (!active || active.tagName === 'BODY') return true
  if (active.tagName === 'TEXTAREA') return active.textLength === 0
  if (!active.isContentEditable) return false
  const empty = parent => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3 && node.length > 0) return false
      if (node.nodeType === 1 && (!['P', 'DIV', 'SPAN', 'BR'].includes(node.tagName) || !empty(node))) return false
    }
    return true
  }
  return empty(active)
}

// Leave native activation, tab order, radio arrows and multiline editing intact.
export function cloakKeyAction(event) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.nativeEvent?.isComposing ||
    event.keyCode === 229 || event.nativeEvent?.keyCode === 229 ||
    event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === 'Escape') return 'cancel'
  const { tagName, type } = event.target
  if (event.key === 'Enter' && tagName === 'INPUT' && (type === 'password' || type === 'text')) return 'submit'
}

// Only adjust the panel scroller. The conversation underneath must stay put.
export function cloakFieldDelta(body, field) {
  const start = field.top - body.top - 4
  const end = field.bottom - body.bottom + 4
  // For a textarea taller than the scroll area, keep its first line in view.
  if (start < 0 || end > start) return start
  return Math.max(0, end)
}

export function answerCloakRequest(controls, payload, onSubmit, onCancel) {
  // A synchronous failure can skip the busy render. Reset every field before the callback.
  for (const { node, reveal } of controls.values()) {
    node.value = ''
    reveal(false)
  }
  return payload ? onSubmit(payload) : onCancel()
}

// The masked input uses a fixed-pitch font. Never mirror a credential into a
// measuring element or React state. Ranges, IME and revealed text use the native caret.
export function cloakCaretOffset(input) {
  const { type, selectionStart, selectionEnd, scrollLeft } = input
  if (type !== 'password' || selectionStart == null || selectionStart !== selectionEnd) return null
  return selectionStart ? `calc(${selectionStart}ch - ${scrollLeft}px)` : '0px'
}

export function createCloakPanel(React) {
  const h = React.createElement
  const css = `
.cloak-panel{
  --surface:var(--dsw-alias-bg-base,#fff);--ink:#16181e;--sub:#343943;--muted:#646975;--rail:#c7cbd6;
  --accent:#505bc3;--focus:#edf0ff;--danger:#a93428;--edge:#dbdbdb;--indent:35px;--right:15px;
  --mono:"Ubuntu Mono","JetBrains Mono","Cascadia Mono","Sarasa Mono SC",var(--ds-font-family-code,ui-monospace),Consolas,monospace;
  --sans:"Noto Sans SC",var(--dsw-font-family,"Microsoft YaHei"),sans-serif;
  width:100%;height:100%;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:auto;
  box-sizing:border-box;container-type:size;isolation:isolate;overflow-wrap:anywhere;scrollbar-width:thin;
  color-scheme:light;background:var(--surface);color:var(--ink);border:1px solid var(--edge);border-radius:14px;
  font:400 13px/18px var(--sans);font-variant-ligatures:none;letter-spacing:0;text-align:left
}
.cloak-panel[data-theme=dark]{
  --surface:#232324;--ink:#f6f7fa;--sub:#d2d5db;--muted:#acb0ba;--rail:#555861;--edge:#373739;
  --accent:#aab6ff;--focus:#303345;--danger:#ffa9a1;color-scheme:dark
}
.cloak-panel *{box-sizing:border-box;min-width:0}
.cloak-panel :is(p,h2,pre,code,kbd,fieldset,button,input,textarea,summary){margin:0;padding:0;border:0;border-radius:0;background:transparent;color:inherit;font:inherit}
.cloak-panel :is(button,summary){cursor:pointer;touch-action:manipulation}
.cloak-panel button:disabled{opacity:.55;cursor:default}
.cloak-panel :focus-visible,.cloak-panel .cp-scopes input:focus-visible+span{outline:2px solid var(--accent);outline-offset:1px;border-radius:3px}
.cloak-panel :is(.cp-head,.cp-row,.cp-box,.cp-cached,.cp-actions,summary,.cp-scopes),.cloak-panel .cp-actions button{display:flex;align-items:center;gap:6px}
.cloak-panel :is(.cp-head,.cp-body,.cp-foot){padding-inline:var(--indent) var(--right)}
.cloak-panel .cp-head{position:relative;flex:none;height:34px;padding-top:10px;gap:10px;font:700 18px/22px var(--mono)}
.cloak-panel .cp-prompt{position:absolute;left:calc(var(--indent) - 24px);color:var(--accent)}
.cloak-panel .cp-word{animation:cloak-word .14s ease-out both}
.cloak-panel .cp-word+.cp-word{font-size:17px;color:var(--accent);font-weight:550;animation-delay:65ms}
.cloak-panel .cp-move{margin-left:auto;display:flex;align-items:center;justify-content:center;gap:5px;min-width:28px;min-height:28px;color:var(--muted);font:500 12px/18px var(--sans)}
.cloak-panel .cp-move svg{flex:none}
@keyframes cloak-word{from{transform:translateX(-2px);opacity:.2}to{transform:translateX(0);opacity:1}}
.cloak-panel .cp-error{color:var(--danger)}
.cloak-panel .cp-form{position:relative;display:flex;flex:1 0 120px;flex-direction:column;min-height:0}
.cloak-panel .cp-form::before{content:"";position:absolute;pointer-events:none;top:0;bottom:23px;left:calc(var(--indent) - 16px);width:10px;border-left:1px solid var(--rail);border-bottom:1px solid var(--rail);border-bottom-left-radius:6px}
.cloak-panel .cp-body{flex:1 1 auto;min-height:42px;overflow:auto;overscroll-behavior:contain;scroll-padding:4px;scrollbar-width:thin;scrollbar-color:var(--rail) transparent}
.cloak-panel :is(.cp-purpose,pre,code){white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:isolate;user-select:text}
.cloak-panel .cp-purpose{font-size:14px;font-weight:500;line-height:24px}
.cloak-panel :is(summary,.cp-scopes){position:relative}
.cloak-panel :is(summary,.cp-scopes)::before{content:"";position:absolute;left:-16px;top:50%;width:10px;border-top:1px solid var(--rail)}
.cloak-panel summary{height:20px;list-style:none;color:var(--muted);font:450 13px/20px var(--mono);gap:1ch}
.cloak-panel summary::-webkit-details-marker{display:none}
.cloak-panel .cp-summary{flex:1;overflow:hidden;white-space:pre;text-overflow:ellipsis;unicode-bidi:isolate}
.cloak-panel .cp-summary b{font-weight:inherit;color:var(--sub)}
.cloak-panel .cp-chevron{width:7px;height:7px;border-right:1.3px solid;border-bottom:1.3px solid;transform:rotate(45deg);margin:0 3px 3px 0;flex:none}
.cloak-panel details[open] .cp-chevron{transform:rotate(225deg);margin-bottom:-3px}
.cloak-panel .cp-detail{padding:4px 0 6px;color:var(--sub);font:400 13px/18px var(--mono)}
.cloak-panel .cp-detail .cp-cwd{margin-top:5px;color:var(--muted)}
.cloak-panel .cp-cached,.cloak-panel .cp-kind,.cloak-panel .cp-reveal{color:var(--muted);font-size:12px}
.cloak-panel .cp-ttl{flex:none;margin-left:auto;color:var(--accent)}
.cloak-panel .cp-row{position:relative;justify-content:space-between;margin:8px 0 3px;min-height:24px}
.cloak-panel .cp-question{position:absolute;left:-24px;top:0;width:17px;text-align:center;background:var(--surface);color:var(--accent);font:700 19px/24px var(--mono)}
.cloak-panel .cp-row label{font:650 17px/22px var(--mono);user-select:text}
.cloak-panel .cp-kind{flex:none}
.cloak-panel .cp-box{margin:0 -3px 1px -6px;padding-left:8px;align-items:flex-start;gap:0;border-radius:5px;background:color-mix(in srgb,var(--focus) 66%,var(--surface))}
.cloak-panel .cp-box:focus-within{background:var(--focus)}
.cloak-panel .cp-box:has([aria-invalid=true]){box-shadow:inset 0 0 0 1px var(--danger)}
.cloak-panel .cp-entry{position:relative;flex:1 1 0;font:400 15px/20px var(--mono)}
.cloak-panel .cp-entry :is(input,textarea){display:block;width:100%;height:32px;padding:6px 8px 6px 0;font:inherit;color:var(--ink);caret-color:var(--accent);outline:none}
.cloak-panel .cp-entry textarea{height:52px;min-height:52px;resize:vertical;scrollbar-width:thin}
.cloak-panel .cp-entry :is(input,textarea)::placeholder{color:var(--muted);font:400 13px/20px var(--sans);opacity:1;text-shadow:none;-webkit-text-security:none}
.cloak-panel .cp-entry .cp-mask{color:transparent;text-shadow:0 0 10px var(--muted)}
@supports (-webkit-text-security:disc){.cloak-panel .cp-entry .cp-mask{-webkit-text-security:disc;color:var(--ink);text-shadow:none}}
.cloak-panel .cp-caret{display:none;position:absolute;pointer-events:none;top:7px;left:clamp(0px,var(--offset,0px),100% - 8px);width:7.5px;height:18px;background:var(--accent);animation:cloak-pulse 1.45s ease-in-out infinite}
@keyframes cloak-pulse{50%{opacity:.58}}
@media(prefers-reduced-motion:reduce){.cloak-panel .cp-word,.cloak-panel .cp-caret{animation:none}}
.cloak-panel input[type=password]:focus+.cp-caret:not([hidden]){display:block}
.cloak-panel input[type=password]:focus:has(+.cp-caret:not([hidden])){caret-color:transparent}
.cloak-panel input[type=password]:focus:placeholder-shown{padding-left:15px}
.cloak-panel input:placeholder-shown+.cp-caret{left:0}
.cloak-panel .cp-reveal{flex:none;display:grid;place-items:center;width:33px;height:32px;outline-offset:-3px}
.cloak-panel .cp-foot{flex:none;padding-bottom:6px}
.cloak-panel .cp-scopes{min-height:32px;justify-content:space-between;color:var(--muted);font-size:12.5px}
.cloak-panel .cp-scopes>span{color:var(--sub)}
.cloak-panel .cp-scopes label{position:relative;cursor:pointer}
.cloak-panel .cp-scopes input{position:absolute;opacity:0;inset:0;width:100%;height:100%;cursor:pointer}
.cloak-panel .cp-scopes label>span{display:flex;align-items:center;min-height:24px;white-space:nowrap}
.cloak-panel .cp-scopes :is(b,.cp-period){font:500 15px/20px var(--mono)}
.cloak-panel .cp-scopes b{display:none;font-weight:600}
.cloak-panel .cp-scopes input:checked+span{color:var(--accent);font-weight:500;gap:3px}
.cloak-panel .cp-scopes input:checked+span b{display:inline}
.cloak-panel .cp-note,.cloak-panel .cp-error,.cloak-panel .cp-paste{padding:3px 0;font-size:12px;line-height:18px}
.cloak-panel .cp-note{color:var(--muted)}
.cloak-panel .cp-paste{color:var(--accent)}
.cloak-panel .cp-actions{min-height:36px;gap:clamp(8px,6cqw,20px);color:var(--sub);font-size:12px}
.cloak-panel .cp-actions button{min-height:28px;white-space:nowrap}
.cloak-panel .cp-actions :is(kbd,svg){font:600 14px/18px var(--mono);color:var(--accent)}
.cloak-panel .cp-actions .cp-submit{font-weight:500}
.cloak-panel .cp-actions .cp-choose{margin-left:auto}
.cloak-panel :is(button:not(:disabled),summary,.cp-scopes label):hover{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.cloak-panel .cp-idle,.cloak-panel .cp-submitted{margin:auto;padding:14px;color:var(--muted)}
.cloak-panel .cp-submitted{font:600 16px/24px var(--sans);color:var(--accent)}
@container (min-width:600px){
  .cloak-panel .cp-foot{display:grid;grid-template-columns:1fr auto;align-items:center;column-gap:16px}
  .cloak-panel .cp-scopes{justify-content:flex-start;gap:clamp(12px,3cqw,24px)}
  .cloak-panel .cp-actions{grid-area:1/2}
  .cloak-panel :is(.cp-note,.cp-error){grid-column:1/-1}
}
@container (max-height:228px){
  .cloak-panel .cp-head{height:28px;padding-top:4px}
  .cloak-panel .cp-purpose{line-height:20px}
  .cloak-panel .cp-row{margin-top:4px}
  .cloak-panel .cp-scopes{min-height:26px}
  .cloak-panel .cp-actions{min-height:29px}
  .cloak-panel :is(.cp-note,.cp-error,.cp-paste){padding-block:1px}
  .cloak-panel .cp-foot{padding-bottom:2px}
  .cloak-panel .cp-form::before{bottom:16px}
}
@container (max-width:290px){
  .cloak-panel :is(.cp-head,.cp-form){--indent:29px;--right:10px}
  .cloak-panel .cp-actions{gap:8px}
  .cloak-panel .cp-actions button{gap:3px}
  .cloak-panel .cp-scopes{gap:3px}
}
@container (max-width:240px){
  .cloak-panel .cp-move span{display:none}
  .cloak-panel .cp-scopes{display:grid;grid-template-columns:1fr 1fr}
  .cloak-panel .cp-scopes>span{display:none}
  .cloak-panel .cp-kind{flex-shrink:1}
  .cloak-panel .cp-actions{flex-wrap:wrap}
  .cloak-panel .cp-actions .cp-choose{display:none}
}
@media(forced-colors:active){.cloak-panel .cp-box:focus-within,.cloak-panel .cp-scopes input:checked+span{outline:2px solid Highlight}.cloak-panel .cp-caret{background:Highlight}}
`
  const durations = [
    [false, '仅本次', '仅用于本次命令，不复用'],
    ['15m', '15m', '当前会话内复用 15 分钟'],
    ['1h', '1h', '当前会话内复用 1 小时'],
    [true, '会话', '复用至手动清除、会话释放或进程退出'],
  ]
  const text = value => String(value ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
  function icon(className, width, height, path, strokeWidth = 1.4) {
    return h('svg', { className, width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': true,
      fill: 'none', stroke: 'currentColor', strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round' }, h('path', { d: path }))
  }
  const prompt = icon('cp-prompt', 16, 16, 'M5.5 2.8 11 8l-5.5 5.2', 2.6)
  const arrows = icon('cp-arrows', 28, 14, 'M1 7h11M5.5 3 1 7l4.5 4M16 7h11m-4.5-4L27 7l-4.5 4', 1.2)
  function clock(ms) {
    const left = Math.max(0, Math.ceil(ms / 1000))
    return String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0')
  }
  function Header({ moveLabel, onMove, busy, onKeyDown }) {
    return h('div', { className: 'cp-head', onKeyDown }, prompt,
      h('span', { className: 'cp-word' }, 'cloak'), ' ', h('span', { className: 'cp-word' }, 'run'),
      onMove && h('button', { type: 'button', className: 'cp-move', disabled: busy, title: moveLabel,
        'aria-label': moveLabel, onMouseDown: event => event.preventDefault(), onClick: onMove },
        icon('cp-position', 16, 16, 'M2 2.5h12v11H2zM10 2.5v11M2 10h8'), h('span', null, moveLabel)))
  }
  function Preview({ request }) {
    const command = text(request.command ?? request.script_path)
    const preview = command.includes('\n') ? command.slice(0, command.indexOf('\n')) + ' …' : command
    return h('details', null,
      h('summary', { title: '查看完整命令和工作目录' }, h('span', null, request.command ? '$' : '脚本'),
        h('span', { className: 'cp-summary' }, preview.split(/(\$\{#?[A-Za-z_]\w*\}|\$[A-Za-z_]\w*)/g)
          .map((token, i) => i % 2 ? h('b', { key: i }, token) : token)), h('span', { className: 'cp-chevron', 'aria-hidden': true })),
      h('div', { className: 'cp-detail' }, h('pre', { 'aria-label': request.command ? 'Bash 命令' : 'Bash 脚本路径' }, command),
        h('div', { className: 'cp-cwd' }, 'cwd ', h('code', null, text(request.cwd)))))
  }
  function Field({ spec, controls, error, report, busy }) {
    const id = React.useId()
    const [show, reveal] = React.useState(false)
    const file = spec.kind === 'file'
    const caret = React.useRef(null)
    const composing = React.useRef(false)
    function moveCaret(event) {
      if (!caret.current) return
      const offset = composing.current || event.type === 'blur' ? null : cloakCaretOffset(event.currentTarget)
      caret.current.hidden = offset == null
      caret.current.style.setProperty('--offset', offset ?? '')
    }
    // Uncontrolled inputs never send typed characters through React state. Clear even on tab switches.
    const ref = React.useCallback(node => {
      if (node) controls.set(spec.name, { node, reveal })
      else {
        const old = controls.get(spec.name)
        if (old) old.node.value = ''
        controls.delete(spec.name)
      }
    }, [controls, spec.name, reveal])
    return h('div', null,
      h('div', { className: 'cp-row' }, h('span', { className: 'cp-question', 'aria-hidden': true }, '?'), h('label', { htmlFor: id }, spec.name),
        h('span', { className: 'cp-kind' }, file ? '临时文件' : '环境变量')),
      h('div', { className: 'cp-box' },
        h('div', { className: 'cp-entry' },
          h(file ? 'textarea' : 'input', {
            id, ref, required: true, disabled: busy, autoComplete: 'off', spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off',
            placeholder: file ? '粘贴多行文件内容' : '输入或粘贴密码', 'aria-invalid': error?.name === spec.name,
            onInput(event) { moveCaret(event); report(null) },
            ...file ? { rows: 2, className: show ? '' : 'cp-mask' } : {
              type: show ? 'text' : 'password',
              onFocus: moveCaret, onSelect: moveCaret, onScroll: moveCaret,
              onBlur(event) { composing.current = false; moveCaret(event) },
              onCompositionStart(event) { composing.current = true; moveCaret(event) },
              onCompositionEnd(event) { composing.current = false; moveCaret(event) },
              onPaste(event) {
                if (!/[\r\n]/.test(event.clipboardData.getData('text/plain'))) return
                event.preventDefault()
                report({ name: spec.name, message: '请移除换行后再粘贴，环境变量只接受单行内容。' })
              },
            },
          }),
          !file && h('span', { ref: caret, className: 'cp-caret', 'aria-hidden': true })),
        h('button', { type: 'button', className: 'cp-reveal', disabled: busy, 'aria-label': (show ? '隐藏 ' : '显示 ') + spec.name,
          onClick: () => reveal(!show) }, icon('cp-eye', 18, 16,
          'M1.5 8Q9-2 16.5 8Q9 18 1.5 8ZM11.3 8a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0' + (show ? 'M2 1l14 14' : ''), 1.2))))
  }
  function Request({ request, onSubmit, onCancel, moveLabel, onMove }) {
    const [now, setNow] = React.useState(Date.now)
    const [controls] = React.useState(() => new Map())
    const [reuse, setReuse] = React.useState(false)
    const [error, report] = React.useState(null)
    const [action, setAction] = React.useState('')
    const [manual, setManual] = React.useState(true)
    const busy = Boolean(action)
    const locked = React.useRef(false)
    const scroller = React.useRef(null)
    const checked = React.useRef(null)
    const group = React.useId()
    const { expiresAt, reusedUntil = {}, reused = [], missing, byteBudget = 262144 } = request
    const until = Math.min(expiresAt ?? Infinity, ...Object.values(reusedUntil))
    const expired = !(until > now)
    const noSpace = byteBudget < missing.length
    React.useEffect(() => {
      if (expired || noSpace) return
      const first = controls.values().next().value?.node
      if (!first) return
      const doc = first.ownerDocument
      const frame = requestAnimationFrame(() => {
        if (first.isConnected && canFocusCredential(doc.activeElement)) first.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(frame)
    }, [controls, expired, noSpace])
    React.useEffect(() => {
      const body = scroller.current
      // Measure after the paste hint disappears, so it does not displace the title.
      if (!body || manual) return
      const ensureVisible = () => {
        const active = body.ownerDocument.activeElement
        if (!body.contains(active) || !active.closest('.cp-box')) return
        body.scrollTop += cloakFieldDelta(body.getBoundingClientRect(), active.getBoundingClientRect())
      }
      const observer = new ResizeObserver(ensureVisible)
      observer.observe(body)
      body.addEventListener('focusin', ensureVisible)
      return () => {
        observer.disconnect()
        body.removeEventListener('focusin', ensureVisible)
      }
    }, [expired, manual])
    React.useEffect(() => {
      if (expired || !Number.isFinite(until)) return
      const timer = setInterval(() => setNow(Date.now()), 1000)
      return () => clearInterval(timer)
    }, [expired, until])
    if (expired) return h('p', { className: 'cp-idle', role: 'status' }, '请求已过期，请返回对话重新发起。')
    function validate() {
      const encoder = new TextEncoder()
      const values = Object.create(null)
      let total = 0
      for (const { name, kind } of missing) {
        const control = controls.get(name)?.node
        const value = control?.value
        const bytes = value && value.length <= 65536 ? encoder.encode(value).length : Infinity
        total += bytes
        let message
        if (!value) message = '请填写 ' + name + '。'
        else if (value.includes('\0') || (kind === 'env' && /[\r\n]/.test(value))) message = '请检查 ' + name + ' 的内容格式。'
        else if (bytes > 65536) message = name + ' 超过 64 KiB，请检查粘贴内容。'
        else if (total > byteBudget) message = '计入复用项后，新内容合计最多 ' + byteBudget + ' 字节。请缩短内容。'
        if (message) { report({ name, message }); control?.focus({ preventScroll: true }); return }
        values[name] = value
      }
      return values
    }
    async function finish(cancel) {
      if (locked.current || (!cancel && noSpace)) return
      if (Date.now() >= until) return setNow(Date.now())
      const values = cancel ? undefined : validate()
      if (!cancel && !values) return
      locked.current = true
      setAction(cancel ? 'cancel' : 'submit')
      try {
        if (await answerCloakRequest(controls, cancel ? null : { values, reuse }, onSubmit, onCancel)) return
      } catch { /* Never display an RPC error payload. */ }
      locked.current = false
      setAction('')
      report({ message: cancel ? '取消状态未确认。请返回对话查看请求状态。' : '提交状态未确认。请先在对话中确认命令是否已执行。' })
    }
    function onKeyDown(event) {
      const command = cloakKeyAction(event)
      if (['Enter', 'Escape', 'Tab', 'ArrowLeft', 'ArrowRight'].includes(event.key)) event.stopPropagation()
      if (!command) return
      event.preventDefault()
      void finish(command === 'cancel')
    }
    // A form landmark without implicit browser submission avoids accepting an IME confirmation.
    return h(React.Fragment, null, h(Header, { moveLabel, onMove, busy, onKeyDown }),
      h('div', { className: 'cp-form', role: 'form', 'aria-label': '填写凭证', 'aria-busy': busy, onKeyDown,
        onFocus(event) { if (event.target.closest('.cp-box')) setManual(false) } },
        h('div', { className: 'cp-body', ref: scroller },
          h('h2', { className: 'cp-purpose' }, text(request.description)), h(Preview, { request }),
          reused.map(name => h('div', { key: name, className: 'cp-cached' }, h('span', null, '将复用'), h('code', null, name),
            h('span', { className: 'cp-ttl' }, Number.isFinite(reusedUntil[name]) ? '剩余 ' + clock(reusedUntil[name] - now) : '当前会话'))),
          manual && h('p', { className: 'cp-paste' }, '请先点击凭证框，再粘贴。'),
          missing.map(spec => h(Field, { key: spec.name, spec, controls, error, report, busy }))),
        h('div', { className: 'cp-foot' },
          h('fieldset', { className: 'cp-scopes', disabled: busy, 'aria-label': '新凭证有效期' },
            h('span', { 'aria-hidden': true }, '有效期'),
            durations.map(([duration, label, title]) => h('label', { key: label, title },
              h('input', { type: 'radio', name: group, checked: reuse === duration, ref: reuse === duration ? checked : null, onChange: () => setReuse(duration) }),
              h('span', { className: typeof duration === 'string' ? 'cp-period' : undefined },
                h('b', { 'aria-hidden': true }, '['), label, h('b', { 'aria-hidden': true }, ']'))))),
          noSpace || error ? h('p', { role: 'alert', className: 'cp-error' }, noSpace ? '凭证容量已满，请取消并减少凭证数量。' : error.message)
            : h('p', { className: 'cp-note' }, '请核对命令，脚本可读取和发送凭证。'),
          h('div', { className: 'cp-actions' },
            h('button', { type: 'button', disabled: noSpace || busy, className: 'cp-submit', onClick: () => finish(false) },
              h('kbd', { 'aria-hidden': true }, 'Enter'), action === 'submit' ? '提交中…' : '提交'),
            h('button', { type: 'button', disabled: busy, className: 'cp-cancel', onClick: () => finish(true) },
              h('kbd', { 'aria-hidden': true }, 'Esc'), action === 'cancel' ? '取消中…' : '取消'),
            h('button', { type: 'button', disabled: busy, className: 'cp-choose', title: '聚焦有效期选项后，使用左右键切换',
              onClick: () => checked.current?.focus() }, arrows, '切换期限')))))
  }
  return function CloakPanel(props) {
    return h('section', { className: 'cloak-panel', 'data-theme': props.theme, 'aria-label': 'Cloak 本机凭证' }, h('style', null, css),
      props.submitted ? h('p', { className: 'cp-submitted', role: 'status' }, '✓ 已提交')
        : props.leaving ? h(Header) : props.request ? h(Request, { ...props, key: props.request.requestId })
        : h('p', { className: 'cp-idle', role: 'status' }, props.reconnecting ? '与本机服务的连接中断，正在重新连接…' : '当前会话没有待填写的凭证。'))
  }
}
