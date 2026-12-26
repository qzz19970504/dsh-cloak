import { z } from "../vendor/zod/v4/index.js";
import { runBash } from "./runner.js";
const MAX_SECRET_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024;
const reserved = /^(?:BASH(?:_.*)?|ENV|SHELLOPTS|SHELL|CDPATH|IFS|PATH|PATHEXT|PWD|OLDPWD|HOME|USERPROFILE|USER|USERNAME|LOGNAME|LANG|LC_.*|TMP|TEMP|TMPDIR|SYSTEMROOT|WINDIR|COMSPEC|MSYS.*|LD_.*|DYLD_.*|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONHOME|RUBYOPT|PERL5OPT|PS[0-4]|PROMPT_COMMAND|HISTFILE|SSH_ASKPASS|GIT_SSH_COMMAND|CLOAK_SHELL|_)$/i;
const nameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/).refine((name) => !reserved.test(name), "Reserved environment variable");
const text = z.string().regex(/\S/).refine((value) => !value.includes("\0"));
const runSchema = z.strictObject({
  command: text.optional(),
  script_path: text.optional(),
  description: text,
  secrets: z.array(z.strictObject({
    name: nameSchema,
    kind: z.enum(["env", "file"]).default("env")
  })).min(1).max(16),
  cwd: text.optional(),
  timeoutMs: z.number().int().min(1).max(6e5).optional()
});
async function ask(prompt, request) {
  const { signal } = request;
  let cancel;
  const stop = new Promise((resolve) => {
    cancel = () => resolve(null);
  });
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await Promise.race([prompt(request), stop]);
  } catch (e) {
    if (signal.aborted) return null;
    if (e instanceof Error && ["PROMPT_TIMEOUT", "BROWSER_OPEN_FAILED"].includes(e.message)) throw Error(e.message);
    throw Error("PROMPT_UNAVAILABLE");
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
function validate(secrets) {
  let total = 0;
  for (const { value, kind } of secrets) {
    if (!value || typeof value !== "string" || value.includes("\0") || kind === "env" && /[\r\n]/.test(value)) {
      throw Error("INVALID_CREDENTIAL");
    }
    const size = Buffer.byteLength(value);
    total += size;
    if (size > MAX_SECRET_BYTES || total > MAX_TOTAL_BYTES) throw Error("INVALID_CREDENTIAL");
  }
}
class Cloak {
  constructor(prompt) {
    this.prompt = prompt;
  }
  #cache = /* @__PURE__ */ new Map();
  busy = false;
  #forget(name) {
    const entry = this.#cache.get(name);
    if (!entry) return 0;
    this.#cache.delete(name);
    clearTimeout(entry.timer);
    entry.revoked.abort();
    return 1;
  }
  // Timers may run late after sleep or a blocked event loop.
  #expire() {
    const now = Date.now();
    for (const [name, entry] of this.#cache) {
      if (entry.until !== void 0 && now >= entry.until) this.#forget(name);
    }
  }
  #remember(secrets, reuse) {
    const duration = reuse === true ? void 0 : reuse === "15m" ? 9e5 : 36e5;
    const now = Date.now();
    for (const secret of secrets) {
      const { name } = secret;
      const entry = { secret, revoked: new AbortController() };
      if (duration !== void 0) {
        entry.until = now + duration;
        entry.timer = setTimeout(() => this.#forget(name), duration).unref();
      }
      this.#cache.set(name, entry);
    }
  }
  list() {
    this.#expire();
    return Array.from(this.#cache.values(), ({ secret: { name, kind } }) => ({ name, kind }));
  }
  clear(name) {
    this.#expire();
    if (name !== void 0) return this.#forget(name);
    const count = this.#cache.size;
    for (const key of this.#cache.keys()) this.#forget(key);
    return count;
  }
  async run(raw, signal = new AbortController().signal) {
    if (signal.aborted) throw Error("CANCELLED");
    if (this.busy) throw Error("BUSY");
    const parsed = runSchema.safeParse(raw);
    if (!parsed.success) throw Error("INVALID_INPUT");
    const input = parsed.data;
    if (input.command === void 0 === (input.script_path === void 0)) throw Error("INVALID_INPUT");
    const names = new Set(input.secrets.map((s) => s.name.toUpperCase()));
    if (names.size !== input.secrets.length) throw Error("INVALID_INPUT");
    this.#expire();
    let byteBudget = MAX_TOTAL_BYTES;
    const deadlines = /* @__PURE__ */ new Map();
    const signals = [signal];
    const missing = input.secrets.filter((spec) => {
      const saved = this.#cache.get(spec.name);
      if (!saved) return true;
      if (saved.secret.kind !== spec.kind) throw Error("KIND_MISMATCH");
      byteBudget -= Buffer.byteLength(saved.secret.value);
      if (saved.until !== void 0) deadlines.set(spec.name, saved.until);
      signals.push(saved.revoked.signal);
      return false;
    });
    if (byteBudget < missing.length) throw Error("INVALID_CREDENTIAL");
    this.busy = true;
    try {
      const provided = /* @__PURE__ */ new Map();
      let reuse = false;
      if (missing.length) {
        const waiting = AbortSignal.any(signals);
        const answer = await ask(this.prompt, {
          input,
          missing,
          signal: waiting,
          byteBudget,
          reusedUntil: Object.fromEntries(deadlines)
        });
        this.#expire();
        if (answer === null || waiting.aborted) throw Error("CANCELLED");
        if (!Array.isArray(answer.values) || answer.values.length !== missing.length || typeof answer.reuse !== "boolean" && answer.reuse !== "15m" && answer.reuse !== "1h") {
          throw Error("INVALID_CREDENTIAL");
        }
        missing.forEach((spec, i) => provided.set(spec.name, { ...spec, value: answer.values[i] }));
        reuse = answer.reuse;
      }
      const credentials = input.secrets.map(({ name }) => {
        const secret = provided.get(name) ?? this.#cache.get(name)?.secret;
        if (!secret) throw Error("CANCELLED");
        return secret;
      });
      validate(credentials);
      if (reuse) this.#remember(provided.values(), reuse);
      return await runBash(input, credentials, signal);
    } finally {
      this.busy = false;
    }
  }
}
export {
  Cloak,
  MAX_SECRET_BYTES,
  MAX_TOTAL_BYTES,
  nameSchema,
  runSchema
};
