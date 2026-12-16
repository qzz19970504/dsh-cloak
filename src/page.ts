// Only the CSP nonce is interpolated. Render all request data via textContent after authentication.
export function page(nonce: string): string {
  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="data:,">
<title>Cloak · 本机凭证</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
:root{
  color-scheme:dark;--base:#0c1727;--well:#070f1c;--line:#32485f;--ink:#ebf4ff;
  --sub:#a4b8ce;--aqua:#64efd4;--amber:#ffca76;--danger:#ffaaa1;
  --code:"Cascadia Mono",Consolas,Menlo,monospace;--gap:clamp(14px,5vw,22px);
  font:14px/1.5 "Microsoft YaHei UI","PingFang SC","Noto Sans CJK SC",system-ui,sans-serif;
  color:var(--ink);background:var(--well);scrollbar-color:#436580 transparent;scrollbar-width:thin
}
body{margin:0;height:100vh;height:100dvh;display:grid;place-items:center end}
[hidden]{display:none!important}
h1,h2,p,pre,fieldset,legend{padding:0;margin:0;border:0}
button,input,textarea{font:inherit;color:inherit;border-radius:0}
button{cursor:pointer;background:none;border:0;padding:0}
button:disabled{opacity:.55;cursor:progress}
:focus-visible{outline:2px solid var(--amber);outline-offset:2px}
::selection{background:var(--aqua);color:var(--well)}
main,form{display:flex;flex-direction:column;min-width:0;min-height:0}
main{width:100%;height:100%;background:var(--base);overflow:hidden}
header,.brand,.countdown,.row,.line,.note,.actions{display:flex;align-items:center;gap:9px}
header{flex:none;padding:13px var(--gap);background:#101f33;border-bottom:1px solid var(--line);justify-content:space-between}
.brand{color:var(--aqua);gap:8px}
.mascot{width:38px;height:38px}
.wordmark{width:75px;height:21px}
h1{margin-left:4px;border-left:1px solid #3c576f;padding-left:12px;font-size:14px;line-height:18px;font-weight:550;color:#c7d8e8}
.countdown{gap:7px;color:var(--amber);font:600 18px/1 var(--code);letter-spacing:.5px;font-variant-numeric:tabular-nums}
.countdown.soon{color:var(--danger)}
.countdown svg{width:14px;height:18px}
#status{margin:auto;padding:24px;text-align:center;color:var(--sub);outline:0}
#status strong{display:block;color:var(--aqua);font-size:20px;margin-bottom:8px}
form{flex:auto}
.scroll{min-height:0;flex:auto;overflow:auto;overflow-wrap:anywhere;padding:18px var(--gap);scroll-padding:14px}
h2{font-size:17px;line-height:1.5;font-weight:600;white-space:pre-wrap;max-height:6em;overflow:auto;unicode-bidi:isolate}
.terminal{margin-top:12px;border:1px solid var(--line);background:var(--well)}
.line{align-items:baseline;font-size:12px;gap:10px;color:var(--sub)}
.line>span{flex:none}
.line code{color:#c0d4e5;font:13px/1.5 var(--code);white-space:pre-wrap;unicode-bidi:isolate;min-width:0}
.working{padding:7px 11px;background:#122137;border-bottom:1px solid #25394e}
#cwd{max-height:4.5em;overflow:auto}
.command{display:flex;align-items:baseline;gap:9px;padding:10px 11px;font:14px/1.5 var(--code)}
#type{color:var(--aqua);font-weight:bold;flex:none}
pre{white-space:pre-wrap;unicode-bidi:isolate;font:inherit;min-width:0;max-height:4.5em;overflow:auto;tab-size:2}
pre.expanded{max-height:none}
#more{display:block;margin:0 11px 8px auto;color:var(--aqua);font-size:13px;text-decoration:underline;text-underline-offset:3px}
#reused{margin-top:9px}
.line .ttl{margin-left:auto;color:var(--aqua);font:13px/1.5 var(--code)}
#fields{margin-top:19px;display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.row{justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:7px}
.row label{font:600 15px/1.4 var(--code);color:var(--ink)}
.kind{font-size:12px;color:var(--sub)}
.control{position:relative;display:flex;border:1px solid #607b97;background:var(--well)}
.control:focus-within{border-color:var(--aqua);box-shadow:inset 3px 0 var(--aqua)}
.control:has([aria-invalid=true]){border-color:var(--danger);box-shadow:inset 3px 0 var(--danger)}
.control input,textarea{width:100%;min-width:0;border:none;background:transparent;padding:10px 10px 10px 13px;outline:none;font:16px/1.4 var(--code)}
textarea{min-height:85px;resize:vertical}
textarea.masked{color:transparent;text-shadow:0 0 9px #d8eeff;caret-color:var(--ink)}
@supports (-webkit-text-security:disc){textarea.masked{color:var(--ink);-webkit-text-security:disc;text-shadow:none}}
::placeholder{font:14px/1.5 "Microsoft YaHei UI","PingFang SC",system-ui,sans-serif;color:#8da1b9;text-shadow:none;opacity:1}
.show{align-self:flex-start;min-height:42px;min-width:54px;color:var(--aqua);font-size:13px}
.show:hover{background:#173d43}
.show:focus-visible{outline-offset:-3px}
fieldset{margin-top:19px;min-width:0}
legend{font-size:13px;font-weight:600;margin-bottom:7px}
.choice{display:grid;grid-template-columns:repeat(3,1fr) 1.4fr;gap:4px}
.choice label{position:relative;cursor:pointer}
.choice input{position:absolute;inset:0;margin:0;opacity:0;width:100%;height:100%;cursor:pointer}
.choice span{display:grid;place-items:center;border:1px solid #405770;min-height:36px;font-size:13px;color:#c1d3e5}
.choice label:hover span{border-color:var(--aqua)}
.choice input:focus-visible+span{outline:2px solid var(--amber);outline-offset:1px}
.choice input:checked+span{background:#123838;border-color:var(--aqua);color:var(--aqua);font-weight:600;box-shadow:inset 0 -2px var(--aqua)}
#hint,.note,#error{font-size:13px;color:var(--sub)}
#hint{margin-top:7px}
footer{flex:none;border-top:1px dashed #39536b;padding:12px var(--gap) 17px}
.note{gap:7px}
.note svg{width:14px;height:16px;flex:none;color:var(--amber)}
#error{color:var(--danger);overflow-wrap:anywhere;max-height:4.5em;overflow:auto}
#error:not(:empty)+.note{display:none}
.actions{margin-top:12px;gap:12px}
.actions button{font-size:15px;font-weight:600;min-height:42px;border:1px solid #577187;flex:1}
#cancel:hover{background:#1d3047}
#submit{color:var(--well);background:var(--aqua);border-color:var(--aqua);flex:2;box-shadow:0 3px #279987}
#submit:hover{background:#96ffe9}
#submit:active{box-shadow:none;transform:translateY(2px)}
@media(min-width:530px){
  body{padding:18px clamp(18px,4vw,64px);background:radial-gradient(circle,#1a3045 1px,transparent 1px) 0 0/16px 16px,var(--well)}
  main{width:424px;height:auto;max-height:100%;border:1px solid #436581;box-shadow:6px 6px #020a14}
}
@media(max-height:570px){header{padding-block:10px}.scroll{padding-block:14px}#fields,fieldset{margin-top:15px}footer{padding-block:10px 14px}}
@media(max-width:345px){h1{font-size:13px;padding-left:7px;margin-left:0}.choice{grid-template-columns:1fr 1fr}.wordmark{width:63px}}
@media(max-width:289px){.wordmark{display:none}h1{border:0;padding:0}}
@media(max-height:380px){main{overflow:auto}form{flex:none}.scroll{overflow:visible}header{position:sticky;top:0;z-index:1}}
@media(forced-colors:active){.choice input:checked+span{outline:3px solid Highlight;outline-offset:-3px}}
</style>
</head>
<body>
<main>
  <header>
    <div class="brand">
      <svg class="mascot" viewBox="0 0 19 19" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">
        <path d="M7 1h6v1h2v2h1v3h1v5h1v3h1v2h-4v1h-4v-2H8v1H4v1H0v-2h2v-2h1v-3h1V6h1V4h1V2h1z"/>
        <path fill="#239f9d" d="M12 2h2v2h1v3h1v5h1v3h1v1h-4v1h-2v-2h-2v-3h2V7h1V4h-1zM5 11h2v2H6v2H4v1H2v-1h2v-2h1z"/>
        <path fill="#07101e" d="M8 5h5v1h1v1h1v3h-2v1H7v-1H6V7h1V6h1zM8 12h3v2h1v2H9v-1H7v-2h1z"/>
        <path fill="#ddfff8" d="M7 3h4v1H8v1H7zM9 8h1v2H9zm4 0h1v2h-1z"/>
        <path fill="#ffca76" d="M8 11h3v2H8z"/>
      </svg>
      <svg class="wordmark" viewBox="0 0 25 7" fill="currentColor" shape-rendering="crispEdges" role="img" aria-label="Cloak">
        <path d="M1 0h4v1H1v5h4v1H1V6H0V1h1zM6 0h2v6h1v1H6V6h1V1H6zM11 2h3v1h-3v3h3v1h-3V6h-1V3h1zm3 1h1v3h-1zM16 2h3v1h1v4h-4V4h3V3h-3zm1 3v1h2V5zM21 0h1v4h1V3h1V2h1v2h-1v1h1v2h-1V6h-1V5h-1v2h-1z" fill-rule="evenodd"/>
      </svg>
      <h1>本机凭证</h1>
    </div>
    <div class="countdown" role="timer" aria-label="请求剩余时间" hidden>
      <svg viewBox="0 0 7 9" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path fill-rule="evenodd" d="M0 0h7v1H6v2H5v1H4v1h1v1h1v2h1v1H0V8h1V6h1V5h1V4H2V3H1V1H0zm2 1v2h3V1zM2 7v1h3V6H2z"/></svg>
      <span id="timer"></span>
    </div>
  </header>
  <p id="status" role="status" tabindex="-1">正在验证本机请求…</p>
  <form autocomplete="off" novalidate hidden>
    <div class="scroll">
      <h2 id="purpose"></h2>
      <div class="terminal">
        <div class="line working"><span>工作目录</span><code id="cwd"></code></div>
        <div class="command"><span id="type"></span><pre id="command" tabindex="0"></pre></div>
        <button type="button" id="more" aria-controls="command" aria-expanded="false" hidden>展开全部</button>
      </div>
      <div id="reused"></div>
      <div id="fields"></div>
      <fieldset aria-describedby="hint">
        <legend>新凭证有效期</legend>
        <div class="choice">
          <label><input type="radio" name="scope" value="once" checked><span>仅本次</span></label>
          <label><input type="radio" name="scope" value="15m"><span>15 分钟</span></label>
          <label><input type="radio" name="scope" value="1h"><span>1 小时</span></label>
          <label><input id="reuse" type="radio" name="scope" value="process"><span>本次进程复用</span></label>
        </div>
        <p id="hint" aria-live="polite"></p>
      </fieldset>
    </div>
    <footer>
      <p id="error" role="alert"></p>
      <p class="note"><svg viewBox="0 0 14 16" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path fill-rule="evenodd" d="M5 0h4v1h3v1h2v8h-1v2h-2v2H9v1H8v1H6v-1H5v-1H3v-2H1v-2H0V2h2V1h3zM5 2v1H2v7h1v1h1v1h2v1h2v-1h2v-1h1v-1h1V3H9V2z"/><path d="M6 4h2v4H6zm0 5h2v2H6z"/></svg>核对后再提交。脚本可以读取和发送凭证。</p>
      <div class="actions"><button type="button" id="cancel">取消</button><button type="submit" id="submit">提交并执行</button></div>
    </footer>
  </form>
</main>
<script nonce="${nonce}">
'use strict'
let token = location.hash.slice(1)
history.replaceState(null, '', '/')
const el = id => document.getElementById(id)
const form = document.querySelector('form')
const clock = document.querySelector('.countdown')
const fields = []
let timer, sending = false, active = false, byteBudget, expiresAt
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
  form.remove()
  clock.hidden = true
  const heading = document.createElement('strong')
  heading.textContent = title
  el('status').replaceChildren(heading, text)
  el('status').hidden = false
  el('status').focus({preventScroll:true})
}
function invalid(control, message) {
  control.setAttribute('aria-invalid', 'true')
  el('error').textContent = message
  control.focus()
}
function addField(spec, index) {
  const file = spec.kind === 'file'
  const container = document.createElement('div')
  const head = document.createElement('div')
  const area = document.createElement('div')
  head.className = 'row'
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
  control.setAttribute('aria-describedby','error')
  control.setAttribute('autocapitalize','off')
  control.setAttribute('autocorrect','off')
  control.placeholder = file ? '粘贴文件内容，可包含多行' : '输入或粘贴凭证'
  if (file) {
    control.rows = 3
    control.className = 'masked'
  } else {
    control.type = 'password'
    control.addEventListener('paste', event => {
      if (/[\n\r]/.test(event.clipboardData.getData('text/plain'))) {
        event.preventDefault()
        invalid(control, '环境变量只接受单行内容，请移除换行后重新粘贴。')
      }
    })
  }
  control.addEventListener('input', () => {
    control.removeAttribute('aria-invalid')
    el('error').textContent = ''
  })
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
function scope() {
  const choice = form.elements.scope.value
  return choice === 'process' ? true : choice === 'once' ? false : choice
}
function scopeHint() {
  const reuse = scope()
  el('hint').textContent = !reuse ? '仅供这条命令使用，下次需要时会重新询问。'
    : reuse === true ? '同一进程内可直接复用，直到手动清除或进程退出。'
    : '同一进程内可复用 '+(reuse === '15m' ? '15 分钟' : '1 小时')+'，到期后需重新输入。'
}
form.addEventListener('change', scopeHint)
function validate() {
  const encoder = new TextEncoder()
  let size = 0
  for (const { name, control } of fields) {
    const value = control.value
    if (!value) return invalid(control, '请填写 '+name+'。')
    if (value.includes('\0')) return invalid(control, name+' 含有空字符，请重新粘贴。')
    const bytes = value.length > 65536 ? Infinity : encoder.encode(value).length
    if (bytes > 65536) return invalid(control, name+' 不能超过 64 KiB，请检查粘贴内容。')
    size += bytes
    if (size > byteBudget) return invalid(control, '计入已复用凭证后，新增内容合计最多 '+byteBudget+' 字节。请缩短内容或分次提交。')
  }
  return true
}
async function finish(cancel) {
  if (sending || !active) return
  if (Date.now() >= expiresAt) return expired()
  if (!cancel && !validate()) return
  sending = true
  el('submit').disabled = el('cancel').disabled = true
  try {
    const response = cancel ? await call('/cancel') : await call('/submit', {
      values:Object.fromEntries(fields.map(item => [item.name, item.control.value])), reuse:scope(),
    })
    if (!active) return
    if (response.status === 400 || response.status === 413) {
      el('error').textContent = '请检查凭证格式和长度，每项最多 64 KiB。'
      sending = false
      el('submit').disabled = el('cancel').disabled = false
      return
    }
    if (response.status === 410) return expired()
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
// Make direction overrides and control characters visible in untrusted task previews.
function display(text) {
  return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu,
    char => '\\u'+char.charCodeAt(0).toString(16).padStart(4, '0'))
}
function countdown(ms) {
  const left = Math.max(0, Math.ceil(ms/1000))
  return String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0')
}
function expired() { end('请求已过期', '请返回对话重新发起请求。') }
function addReused(name, until) {
  const line = document.createElement('div')
  line.className = 'line'
  const label = document.createElement('span')
  label.textContent = '将复用'
  const id = document.createElement('code')
  id.textContent = name
  const ttl = document.createElement('span')
  ttl.className = 'ttl'
  line.append(label, id, ttl)
  el('reused').append(line)
  if (!Number.isFinite(until)) ttl.textContent = '进程内'
  return now => { if (Number.isFinite(until)) ttl.textContent = '剩余 '+countdown(until-now) }
}
async function init() {
  try {
    if (!/^[-_a-zA-Z0-9]{43}$/.test(token)) throw Error()
    const response = await call('/details')
    if (!response.ok) throw Error()
    const data = await response.json()
    if (!token) return
    byteBudget = data.byteBudget ?? 256 * 1024
    expiresAt = data.expiresAt
    el('purpose').textContent = display(data.description)
    const command = el('command')
    el('type').textContent = data.command ? '$' : '脚本'
    command.setAttribute('aria-label', data.command ? 'Bash 命令' : 'Bash 脚本路径')
    command.textContent = display(data.command ?? data.script_path)
    el('cwd').textContent = display(data.cwd)
    const update = data.reused.map(name => addReused(name, data.reusedUntil?.[name]))
    data.missing.forEach(addField)
    scopeHint()
    el('status').hidden = true
    form.hidden = clock.hidden = false
    active = true
    const more = el('more')
    const measure = () => { more.hidden = !command.classList.contains('expanded') && command.scrollHeight <= command.clientHeight + 1 }
    more.addEventListener('click', () => {
      const expanded = command.classList.toggle('expanded')
      more.textContent = expanded ? '收起命令' : '展开全部'
      more.setAttribute('aria-expanded', String(expanded))
      if (!expanded) command.scrollTop = 0
      command.scrollIntoView({block:'nearest'})
    })
    measure()
    window.addEventListener('resize', measure)
    if (byteBudget < fields.length) {
      el('error').textContent = '复用凭证已占满本次容量。请取消后减少凭证数量。'
      el('submit').disabled = true
    } else if (matchMedia('(pointer:fine)').matches) fields[0].control.focus({preventScroll:true})
    const tick = () => {
      const now = Date.now()
      if (now >= expiresAt) return expired()
      el('timer').textContent = countdown(expiresAt-now)
      clock.classList.toggle('soon', expiresAt-now <= 30000)
      update.forEach(refresh => refresh(now))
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
