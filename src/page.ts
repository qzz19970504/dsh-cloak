// The unauthenticated document contains no runtime data except its CSP nonce.
export function page(nonce: string): string {
  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="data:,">
<title>Cloak 本机凭证</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
:root{--navy:#142e49;--ink:#18314a;--mist:#eef3f5;--mint:#87e6ce;--blue:#185fa2;--paper:#fff;--mono:"Cascadia Mono",Consolas,monospace}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:32px 20px;background:var(--mist);color:var(--ink);font:15px/1.55 "Segoe UI Variable Text","Microsoft YaHei UI","PingFang SC",system-ui,sans-serif}
[hidden]{display:none!important}
main{width:min(100%,950px);display:grid;grid-template-columns:42% 58%;box-shadow:0 18px 50px #15334a17;border-radius:16px;overflow:hidden;background:var(--paper)}
aside,form{padding:clamp(26px,4vw,42px);min-width:0}
aside{display:flex;flex-direction:column;background:var(--navy);color:var(--paper);overflow-wrap:anywhere}
.brand,.head,.buttons,.field-head,.choice{display:flex;align-items:center;gap:10px}
.brand{font-size:21px;font-weight:650;letter-spacing:-.5px}
.brand svg{color:var(--mint)}
.brand small{font-size:13px;color:var(--mint);font-weight:500;letter-spacing:0;margin-left:auto}
h1,h2,p,pre,dl,dd{margin:0}
h1{font-size:25px;line-height:1.35}
h2{font-size:21px;line-height:1.5;margin-top:40px;white-space:pre-wrap;max-height:9em;overflow:auto}
dt{color:#aac5de;font-size:13px;margin:22px 0 6px}
dd,pre{font:14px/1.65 var(--mono);white-space:pre-wrap;unicode-bidi:isolate;max-height:13em;overflow:auto}
pre{padding:12px 14px;color:#e4fff8;background:#0a2136;border-left:3px solid var(--mint)}
#reused{color:var(--mint)}
.note{margin-top:auto;padding-top:32px;font-size:13px;color:#c8dbea}
.head,.field-head{justify-content:space-between}
#timer{font-size:13px;font-variant-numeric:tabular-nums;color:#486179}
#timer.soon,[role=alert]{color:#ab3928}
#fields{display:grid;gap:20px;margin:26px 0 22px}
.field-head{margin-bottom:7px;flex-wrap:wrap;gap:4px}
.field-head label{font:600 15px/1.5 var(--mono);overflow-wrap:anywhere}
.kind,#hint,[role=alert]{font-size:13px}
.kind,#hint{color:#51657b}
.control{position:relative}
.control input,textarea{display:block;width:100%;padding:11px 61px 11px 13px;border:1px solid #9aafc1;border-radius:7px;background:var(--paper);color:var(--ink);font:15px/1.5 var(--mono);resize:vertical}
textarea{min-height:105px}
textarea.masked{color:transparent;text-shadow:0 0 8px #587187;caret-color:var(--ink)}
@supports (-webkit-text-security:disc){textarea.masked{color:var(--ink);-webkit-text-security:disc;text-shadow:none}}
::placeholder{font:14px/1.5 "Microsoft YaHei UI",system-ui,sans-serif;color:#60748a;text-shadow:none;opacity:1}
button{border:0;cursor:pointer;min-height:44px;padding:0 19px;color:var(--ink);font:inherit;font-weight:600;border-radius:7px;background:var(--mist)}
button:hover{background:#dfe9ee}
button:disabled{opacity:.6;cursor:progress}
.show{background:transparent;position:absolute;right:4px;top:4px;color:var(--blue);padding:0 10px;font-size:13px;min-height:36px}
:focus-visible{outline:3px solid #3384cc;outline-offset:3px}
fieldset{border:none;margin:0;padding:0;min-width:0}
legend{font-weight:600;padding:0;font-size:14px}
.choice{flex-wrap:wrap;gap:8px 24px;margin-top:6px}
.choice label{display:flex;align-items:center;gap:7px;min-height:32px;cursor:pointer;font-size:14px}
input[type=radio]{width:17px;height:17px;margin:0;accent-color:var(--blue)}
#hint{margin-top:4px;min-height:3em}
.buttons{justify-content:flex-end;margin-top:22px}
#submit{background:var(--blue);color:#fff}
#submit:hover{background:#104a84}
#status{max-width:28em;text-align:center;line-height:2}
#status strong{display:block;font-size:23px}
@media(max-width:740px){body{display:block;padding:0;background:var(--paper)}main{display:block;border-radius:0;box-shadow:none}aside,form{padding:22px}h2{margin-top:16px;font-size:18px}dt{margin-top:14px}.note{padding-top:16px}.buttons button{flex:1}#status{margin:25vh auto;padding:18px}.control input,textarea{font-size:16px}}
</style>
</head>
<body>
<p id="status" role="status" tabindex="-1">正在验证本机请求…</p>
<main hidden>
  <aside aria-label="执行内容">
    <div class="brand"><svg width="31" height="34" viewBox="0 0 32 36" fill="none" aria-hidden="true"><path d="M16 2C8 2 6 8 5 15L2 29l10 4 4-9 4 9 10-4-3-14C26 8 24 2 16 2Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M16 7q-6 0-7 10l7 4 7-4Q22 7 16 7Z" fill="currentColor"/><circle cx="16" cy="14" r="2.5" fill="#142e49"/><path d="M16 14v5" stroke="#142e49" stroke-width="2"/></svg>Cloak<small>本机请求</small></div>
    <h2 id="purpose"></h2>
    <dl>
      <dt id="type"></dt><dd><pre id="command" tabindex="0"></pre></dd>
      <dt>工作目录</dt><dd id="cwd"></dd>
      <dt id="existing">将复用的凭证</dt><dd id="reused"></dd>
    </dl>
    <p class="note">请先核对执行内容。输入将交给本机 Cloak，运行的脚本可以读取和发送这些凭证。</p>
  </aside>
  <form autocomplete="off">
    <div class="head"><h1>输入凭证</h1><span id="timer" role="timer"></span></div>
    <div id="fields"></div>
    <fieldset aria-describedby="hint">
      <legend>新凭证的使用范围</legend>
      <div class="choice">
        <label><input type="radio" name="scope" value="once" checked>仅本次</label>
        <label><input id="reuse" type="radio" name="scope" value="process">本次进程复用</label>
      </div>
      <p id="hint"></p>
    </fieldset>
    <p id="error" role="alert"></p>
    <div class="buttons"><button type="button" id="cancel">取消</button><button id="submit" type="submit">提交并执行</button></div>
  </form>
</main>
<script nonce="${nonce}">
'use strict'
let token = location.hash.slice(1)
history.replaceState(null, '', '/')
const el = id => document.getElementById(id)
const form = document.querySelector('form')
const main = document.querySelector('main')
const fields = []
let timer, sending = false, active = false
function call(path, data = {}, keepalive = false) {
  return fetch(path, { method:'POST', cache:'no-store', credentials:'omit', redirect:'error', keepalive,
    headers:{'Content-Type':'application/json', Authorization:'Bearer '+token}, body:JSON.stringify(data) })
}
function end(title, text) {
  active = false
  clearInterval(timer)
  token = ''
  for (const item of fields) item.control.value = ''
  fields.length = 0
  main.remove()
  const heading = document.createElement('strong')
  heading.textContent = title
  el('status').replaceChildren(heading, text)
  el('status').hidden = false
  el('status').focus({preventScroll:true})
}
function addField(spec, index) {
  const file = spec.kind === 'file'
  const container = document.createElement('div')
  const head = document.createElement('div')
  const area = document.createElement('div')
  head.className = 'field-head'
  area.className = 'control'
  const label = document.createElement('label')
  label.textContent = spec.name
  const kind = document.createElement('span')
  kind.className = 'kind'
  kind.textContent = file ? '临时文件 · 传入路径' : '环境变量 · 单行'
  head.append(label, kind)
  const control = document.createElement(file ? 'textarea' : 'input')
  fields.push({name:spec.name, control})
  label.htmlFor = control.id = 'secret-'+index
  control.required = true
  control.autocomplete = 'off'
  control.spellcheck = false
  control.setAttribute('autocapitalize','off')
  control.setAttribute('autocorrect','off')
  control.placeholder = file ? '粘贴文件内容，可包含多行' : '输入或粘贴凭证'
  if (file) {
    control.rows = 4
    control.className = 'masked'
  } else {
    control.type = 'password'
    control.addEventListener('paste', event => {
      if (/[\n\r]/.test(event.clipboardData.getData('text/plain'))) {
        event.preventDefault()
        el('error').textContent = '环境变量只接受单行内容，请移除换行后重新粘贴。'
      }
    })
  }
  control.addEventListener('input', () => { el('error').textContent = '' })
  const show = document.createElement('button')
  show.type = 'button'
  show.className = 'show'
  show.textContent = '显示'
  show.setAttribute('aria-label', '显示 '+spec.name)
  show.addEventListener('click', () => {
    const reveal = show.textContent === '显示'
    if (file) control.classList.toggle('masked', !reveal)
    else control.type = reveal ? 'text' : 'password'
    show.textContent = reveal ? '隐藏' : '显示'
    show.setAttribute('aria-label', show.textContent+' '+spec.name)
  })
  area.append(control, show)
  container.append(head, area)
  el('fields').append(container)
}
function scopeHint() {
  el('hint').textContent = el('reuse').checked
    ? '此 Cloak 进程内的后续命令可按名称直接复用，直到手动清除或进程退出。'
    : '仅供这条命令使用。下次需要时会重新询问。'
}
form.addEventListener('change', scopeHint)
async function finish(cancel) {
  if (sending || !active) return
  sending = true
  el('submit').disabled = el('cancel').disabled = true
  try {
    const response = cancel ? await call('/cancel') : await call('/submit', {
      values:Object.fromEntries(fields.map(item => [item.name, item.control.value])), reuse:el('reuse').checked,
    })
    if (!active) return
    if (response.status === 400 || response.status === 413) {
      el('error').textContent = '请检查凭证格式和长度。每项最多 64 KiB，总计最多 256 KiB。'
      sending = false
      el('submit').disabled = el('cancel').disabled = false
      return
    }
    if (!response.ok) throw Error()
    end(cancel ? '已取消' : '凭证已提交', cancel ? '本次命令不会执行，可以关闭此页。' : '可关闭此页，返回对话查看执行结果。')
  } catch {
    end('无法确认提交状态', '请返回对话查看本次请求的结果。')
  }
}
form.addEventListener('submit', e => { e.preventDefault(); finish(false) })
el('cancel').addEventListener('click', () => finish(true))
window.addEventListener('pagehide', () => {
  if (active && !sending) call('/cancel', {}, true).catch(() => {})
  end('页面已关闭', '请返回对话查看请求状态。')
})
// Make invisible direction overrides and unexpected control characters visible in command previews.
function display(text) {
  return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu,
    char => '\\u'+char.charCodeAt(0).toString(16).padStart(4, '0'))
}
async function init() {
  try {
    if (!/^[-_a-zA-Z0-9]{43}$/.test(token)) throw Error()
    const response = await call('/details')
    if (!response.ok) throw Error()
    const data = await response.json()
    el('purpose').textContent = display(data.description)
    el('type').textContent = data.command ? 'Bash 命令' : 'Bash 脚本路径'
    el('command').textContent = display(data.command ?? data.script_path)
    el('cwd').textContent = display(data.cwd)
    el('existing').hidden = el('reused').hidden = !data.reused.length
    el('reused').textContent = data.reused.join('、')
    data.missing.forEach(addField)
    scopeHint()
    el('status').hidden = true
    main.hidden = false
    active = true
    const tick = () => {
      const left = Math.ceil((data.expiresAt - Date.now()) / 1000)
      if (left <= 0) { end('请求已过期', '请返回对话重新发起请求。'); return }
      el('timer').textContent = '剩余 '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')
      el('timer').classList.toggle('soon',left <= 30)
    }
    timer = setInterval(tick, 1000)
    tick()
  } catch {
    end('链接无效或已过期', '请返回对话重新发起请求。')
  }
}
init()
</script>
</body>
</html>`
}
