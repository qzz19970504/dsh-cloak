import { execFile } from "node:child_process";
import { lstat, mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
const exec = promisify(execFile);
const helperOptions = { windowsHide: true, timeout: 3e3, killSignal: "SIGKILL" };
const windows = process.platform === "win32";
const systemTool = (name) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", name + ".exe");
function normalizeFile(value) {
  const text = value.replaceAll("\r\n", "\n");
  return text.endsWith("\n") ? text : text + "\n";
}
async function ownerSid() {
  const { stdout } = await exec(systemTool("whoami"), ["/user", "/fo", "csv", "/nh"], helperOptions);
  const sid = stdout.match(/S-1-\d+(?:-\d+)+/)?.[0];
  if (!sid) throw new Error("Cannot resolve Windows account");
  return "*" + sid;
}
async function restrict(path, grant) {
  await exec(systemTool("icacls"), [path, "/inheritance:r", "/grant:r", grant, "/L"], helperOptions);
}
async function withFiles(secrets, use) {
  const files = secrets.filter((s) => s.kind === "file");
  const paths = /* @__PURE__ */ Object.create(null);
  if (!files.length) return use(paths);
  const owner = windows ? await ownerSid() : "";
  const dir = await mkdtemp(join(tmpdir(), "cloak-"));
  const dirInfo = await lstat(dir, { bigint: true });
  const created = /* @__PURE__ */ new Map();
  try {
    if (windows) await restrict(dir, `${owner}:(OI)(CI)F`);
    for (const [i, { name, value }] of files.entries()) {
      const path = join(dir, `key-${i}`);
      const handle = await open(path, "wx", 384);
      paths[name] = path;
      try {
        if (windows) {
          created.set(path, (await handle.stat({ bigint: true })).ino);
          await restrict(path, `${owner}:R`);
        }
        await handle.writeFile(normalizeFile(value), "utf8");
      } finally {
        await handle.close();
      }
    }
    return await use(paths);
  } finally {
    const current = await lstat(dir, { bigint: true });
    if (!current.isDirectory() || current.dev !== dirInfo.dev || current.ino !== dirInfo.ino) {
      throw Error("FILE_ERROR");
    }
    await Promise.allSettled(Array.from(created, async ([path, ino]) => {
      const info = await lstat(path, { bigint: true });
      if (info.isFile() && info.nlink === 1n && info.ino === ino && info.dev === dirInfo.dev) {
        await restrict(path, `${owner}:M`);
      }
    }));
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
}
export {
  normalizeFile,
  systemTool,
  withFiles
};
