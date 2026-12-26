import { StringDecoder } from "node:string_decoder";
import { normalizeFile } from "./files.js";
const LIMIT = 16 * 1024;
const TRUNCATED = "\n[TRUNCATED]";
function masks(secrets) {
  const replacements = /* @__PURE__ */ new Map();
  for (const { name, value, kind } of secrets) {
    const variants = /* @__PURE__ */ new Set([value]);
    if (kind === "file") {
      const lf = normalizeFile(value);
      for (const line of [lf, lf.replace(/\n+$/, "")]) {
        variants.add(line);
        variants.add(line.replaceAll("\n", "\r\n"));
      }
    }
    const add = (text) => {
      if (text && !replacements.has(text)) replacements.set(text, `[REDACTED:${name}]`);
    };
    for (const text of variants) {
      add(text);
      const b64 = Buffer.from(text).toString("base64");
      const url = b64.replaceAll("+", "-").replaceAll("/", "_");
      for (const encoding of [b64, url]) {
        add(encoding);
        add(encoding.replace(/=+$/, ""));
      }
      for (const width of [64, 76]) {
        if (b64.length <= width) continue;
        const wrapped = b64.match(new RegExp(`.{1,${width}}`, "g"));
        add(wrapped.join("\n"));
        add(wrapped.join("\r\n"));
      }
    }
  }
  return [...replacements].map(([value, label]) => ({ needle: Buffer.from(value), label }));
}
class Output {
  constructor(rules) {
    this.rules = rules;
    this.data = Buffer.alloc(LIMIT + Math.max(0, ...rules.map((r) => r.needle.length)));
  }
  data;
  size = 0;
  overflow = false;
  push = (chunk) => {
    if (this.size + chunk.length > LIMIT) this.overflow = true;
    this.size += chunk.copy(this.data, this.size);
  };
  finish(suffix = "") {
    const data = this.data.subarray(0, this.size);
    const limit = Math.min(this.size, LIMIT);
    const spans = /* @__PURE__ */ new Map();
    for (const { needle, label } of this.rules) {
      let start = data.indexOf(needle);
      while (start >= 0 && start < limit) {
        const end = start + needle.length;
        if ((spans.get(start)?.end ?? 0) < end) spans.set(start, { end, label });
        start = data.indexOf(needle, start + 1);
      }
    }
    const parts = [];
    let cursor = 0;
    for (const start of [...spans.keys()].sort((a, b) => a - b)) {
      const { end, label } = spans.get(start);
      if (start >= cursor) parts.push(data.toString("utf8", cursor, start), label);
      cursor = Math.max(cursor, end);
    }
    if (cursor < limit) {
      const last = data.subarray(cursor, limit);
      parts.push(this.overflow ? new StringDecoder("utf8").write(last) : last.toString("utf8"));
    }
    this.data.fill(0);
    const text = parts.join("");
    if (!this.overflow && Buffer.byteLength(text + suffix) <= LIMIT) return text + suffix;
    const tail = TRUNCATED + suffix;
    const prefix = Buffer.from(text).subarray(0, LIMIT - Buffer.byteLength(tail));
    return new StringDecoder("utf8").write(prefix) + tail;
  }
}
export {
  Output,
  masks
};
