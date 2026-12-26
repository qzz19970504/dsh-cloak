// The Session panel and composer each own their layout. Fit into the free gutter
// below the card or, when that is too short, beside it and above the composer.
export function cloakDock(viewport, probe, input) {
  const gap = 12
  // Measured on DSH 0.3: the environment slot spans the inner scroll box.
  // The composer probe is a zero-height line at the top of its input card.
  const card = probe?.width >= 230 && probe.width <= 380 && probe.height >= 44
    ? { left: probe.left - 8, right: probe.right + 8, bottom: probe.bottom + 7 }
    : null
  const { offsetLeft = 0, offsetTop = 0 } = viewport
  // Keep fractional CSS pixels at non-integer zoom. The card owns the outer
  // horizontal inset. Use our own margin only when the card is folded away.
  const outerWidth = card ? Math.max(300, Math.min(360, probe.width + 16)) : 300
  const width = Math.max(1, Math.min(outerWidth, viewport.width - 2 * gap))
  const right = offsetLeft + viewport.width - (card ? 0 : gap)
  const bottom = offsetTop + viewport.height - gap
  const aboveInput = Math.min(bottom, input ? input.top - gap : bottom)
  let x = Math.min(right, card?.right ?? right)
  let y = input && x - width < input.right + gap ? aboveInput : bottom
  let start = Math.max(offsetTop, card?.bottom ?? offsetTop) + gap
  if (card && y - start < 120) {
    // A separately opened card may occupy the composer's column. Try its
    // left side on desktop, or use the whole space below it on a phone.
    if (card.left >= offsetLeft + width + 2 * gap) {
      x = Math.min(right, card.left - gap)
      start = offsetTop + gap
      y = aboveInput
    }
    if (y - start < 120) y = bottom
    if (y - start < 120) start = offsetTop + gap
  }
  // When the keyboard leaves only a short strip, the panel scrolls in it.
  if (y <= start) y = bottom
  const height = Math.min(246, y - start)
  return { left: Math.max(offsetLeft, x - width), top: Math.max(offsetTop, y - height), width, height: Math.max(1, height) }
}

export function createCloakClient(React, Panel) {
  const h = React.createElement
  const motion = 220
  const confirmation = 400
  const css = `
.dsh-cloak-dock{position:fixed;pointer-events:none;overflow:clip;isolation:isolate}
.dsh-cloak-slide{height:100%;pointer-events:auto;animation:dsh-cloak-in ${motion}ms cubic-bezier(.2,.75,.25,1) both}
.dsh-cloak-slide[aria-hidden=true]{pointer-events:none;animation:dsh-cloak-out ${motion}ms cubic-bezier(.4,0,.7,.3) both}
@keyframes dsh-cloak-in{from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}}
@keyframes dsh-cloak-out{from{transform:translateX(0);opacity:1}to{transform:translateX(100%);opacity:0}}
@media(prefers-reduced-motion:reduce){.dsh-cloak-slide,.dsh-cloak-slide[aria-hidden=true]{animation:none}.dsh-cloak-slide[aria-hidden=true]{visibility:hidden}}
`
  return {
    inject: ['slots', 'connection', 'sidebarRight', 'theme'],
    apply(ctx) {
      ctx.effect(() => {
        const { mounted } = ctx.sidebarRight
        const listeners = new Set()
        const probes = new Map()
        let state = null, answering, generation = 0
        let lifetime, retry, timer, disposed = false
        const snapshot = () => state
        const subscribe = listener => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }
        function update(next, deadline) {
          clearTimeout(timer)
          state = next
          if (deadline != null) {
            timer = setTimeout(() => {
              if (state !== next) return
              if (next.request || (next.submitted && !next.leaving)) leave()
              else update(null)
            }, Math.max(0, deadline - Date.now()))
          }
          for (const fn of listeners) fn()
        }
        function leave() {
          const { sessionId, key, submitted } = state
          update({ sessionId, key, request: null, submitted, leaving: true }, Date.now() + motion)
        }
        function show(request) {
          update({ sessionId: request.sessionId, key: ++generation, request }, request.expiresAt)
        }
        function isValidExpiry({ expiresAt }) {
          return expiresAt === null || (Number.isFinite(expiresAt) && expiresAt > Date.now())
        }
        async function answer(view, method, body) {
          const request = view.request
          if (disposed || !request || view !== state || answering?.view === view ||
            mounted.getSnapshot() !== request.sessionId || !isValidExpiry(request)) return false
          const { sessionId, requestId } = request
          const { signal } = lifetime
          const attempt = { view, closed: false }
          answering = attempt
          try {
            const reply = await ctx.connection.rpc.call('/dsh-cloak', method, { sessionId, requestId, ...body }, signal)
            if (reply.ok !== true || reply.value?.ok !== true || signal.aborted ||
              state !== view || !isValidExpiry(request)) return false
            if (method === 'submit') {
              update({ sessionId, key: view.key, request: null, submitted: true }, Date.now() + confirmation)
            } else leave()
            return true
          } catch { return false }
          finally {
            if (answering === attempt) answering = undefined
            if (state === view && attempt.closed) leave()
          }
        }

        // Zero-flow probes in additive slots. Only read our own elements; never
        // inspect or change the shell DOM, section order or sidebar navigation.
        function probe(kind) {
          return function Probe({ sessionId }) {
            const view = React.useSyncExternalStore(subscribe, snapshot, snapshot)
            const attach = React.useCallback(node => {
              if (node) probes.set(kind, { sessionId, node })
              else if (probes.get(kind)?.sessionId === sessionId) probes.delete(kind)
            }, [sessionId])
            if (!view || sessionId !== view.sessionId) return null
            return h('span', { ref: attach, 'aria-hidden': true, 'data-cloak-probe': kind,
              style: { position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0 } })
          }
        }
        function bounds(kind, sessionId) {
          const probe = probes.get(kind)
          if (probe?.sessionId !== sessionId || !probe.node.isConnected) return
          const rect = probe.node.getBoundingClientRect()
          if (rect.width > 0) return rect
        }
        function Dock({ view, theme }) {
          const frame = React.useRef(null)
          const layout = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect
          layout(() => {
            const node = frame.current
            const win = node.ownerDocument.defaultView
            let handle, last
            // ResizeObserver misses position-only changes (animated columns,
            // a growing composer). Sample while visible, write only on change.
            function position() {
              const viewport = win.visualViewport ?? { width: win.innerWidth, height: win.innerHeight }
              const card = bounds('card', view.sessionId)
              const input = bounds('input', view.sessionId)
              const rect = cloakDock(viewport, card, input)
              for (const key of ['left', 'top', 'width', 'height']) {
                if (rect[key] !== last?.[key]) node.style[key] = rect[key] + 'px'
              }
              last = rect
              handle = win.requestAnimationFrame(position)
            }
            position()
            return () => win.cancelAnimationFrame(handle)
          }, [view.sessionId])
          const { request, leaving, reconnecting, submitted } = view
          return h('div', { ref: frame, className: 'dsh-cloak-dock' },
            h('style', null, css),
            h('div', { className: 'dsh-cloak-slide', 'aria-hidden': leaving || undefined },
              h(Panel, { request, theme, leaving, reconnecting, submitted,
                onSubmit: ({ values, reuse }) => answer(view, 'submit', { values, reuse }),
                onCancel: () => answer(view, 'cancel', {}),
              })))
        }
        function Body({ useTheme }) {
          const theme = useTheme(snapshot => snapshot.active.colorScheme)
          const view = React.useSyncExternalStore(subscribe, snapshot, snapshot)
          if (!view || view.sessionId !== mounted.getSnapshot()) return null
          return h(Dock, { key: view.key, view, theme })
        }

        // The Host can wake the long poll before the answer RPC resolves. Keep
        // the cleared, busy form until acknowledgement, but poll for new work.
        const pendingId = () => answering?.closed && answering.view === state ? null : state?.request?.requestId ?? null

        // Poll only the foreground session. Ignore stale replies, including A → B → A.
        async function poll(sessionId, signal) {
          while (!signal.aborted) {
            try {
              const after = pendingId()
              const result = await ctx.connection.rpc.call('/dsh-cloak', 'pending', { sessionId, after, waitMs: 10000 }, signal)
              if (signal.aborted || mounted.getSnapshot() !== sessionId) return
              // An earlier poll may already contain the next request. Only
              // discard results for the prompt that settled in the meantime.
              if (after !== pendingId() && (!result.value || result.value.requestId === after)) continue
              if (!result.ok) throw Error()
              const next = result.value
              if (next != null && (!next.requestId || next.sessionId !== sessionId || !isValidExpiry(next))) throw Error()
              if (!next) {
                if (state?.reconnecting) update(null)
                else if (state?.request) {
                  if (answering?.view === state) answering.closed = true
                  else leave()
                }
              } else if (next.requestId !== after) show(next)
            } catch {
              if (signal.aborted) return
              if (state?.request) {
                update({ sessionId, key: state.key, request: null, reconnecting: true }, state.request.expiresAt)
              }
              retry = setTimeout(() => poll(sessionId, signal), 1200)
              return
            }
          }
        }
        function reset() {
          clearTimeout(retry)
          lifetime?.abort()
          answering = undefined
          update(null)
          const sessionId = mounted.getSnapshot()
          if (sessionId && !disposed) {
            lifetime = new AbortController()
            void poll(sessionId, lifetime.signal)
          }
        }
        const remove = [
          ['conversation.session.panel.environment.row', probe('card')],
          ['conversation.input.overlay', probe('input')],
          ['shell.overlay', Body],
        ].map(([name, component]) => ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'dsh-cloak' }, component)))
        const unsubscribe = mounted.subscribe(reset)
        reset()
        return () => {
          disposed = true
          unsubscribe()
          reset()
          for (const dispose of remove) dispose()
          probes.clear()
          listeners.clear()
        }
      }, 'cloak: active session credential request')
    },
  }
}
