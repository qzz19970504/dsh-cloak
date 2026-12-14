# cloak-mcp

让支持 stdio 的 MCP 客户端在本机执行 Bash。模型只声明凭证名称和用途，你在本机浏览器里输入值。服务收集本次命令的输出，在返回前遮盖匹配的凭证。

**先核对命令或脚本，再提交凭证。** 运行的代码能读取凭证，也能写文件和联网。请只连接可信的客户端，使用权限尽量小、有效期尽量短的凭证。

## 启动

需要 Node.js 22.14 或更新版本、npm、Bash 和可打开默认浏览器的本地桌面。浏览器和服务必须能访问同一个 `127.0.0.1`。无桌面服务器、容器及远程会话可能无法完成录入。

在项目目录安装锁定的依赖并编译。以下为 Windows PowerShell 示例。

```powershell
Set-Location D:/CodeField/dsh-clock
npm ci
npm run build
```

在客户端新增 stdio 服务。以下示例适用于读取 `mcpServers` 的客户端。其他客户端可直接填写相同的 `command` 和 `args`。

```json
{
  "mcpServers": {
    "cloak": {
      "command": "node",
      "args": ["D:/CodeField/dsh-clock/dist/index.js"]
    }
  }
}
```

如果客户端找不到 `node`，将 `command` 改为 Node.js 可执行文件的绝对路径。手动运行 `node D:/CodeField/dsh-clock/dist/index.js` 时，进程静默等待 MCP 消息，按 Ctrl+C 可停止。标准输出只传 MCP 协议消息，请让客户端直接启动 Node。

- Windows 优先使用已准备好的 Niubash，其次尝试 Git Bash。可以在上例的 `cloak` 配置内增加 `"env": { "CLOAK_SHELL": "C:/Program Files/Git/bin/bash.exe" }`。只填写可信 Bash 可执行文件的绝对路径，不加参数。不要使用 WindowsApps 的 WSL 启动别名或 PowerShell。
- macOS 和 Linux 使用本机 Bash。也能用 `CLOAK_SHELL` 指定绝对路径，如 `/bin/bash`。
- 表单等待上限为 180 秒。Bash 默认最多运行 120 秒。有些 MCP 客户端默认 60 秒就会取消请求。建议将客户端工具超时设为大于表单时间与执行时间之和，例如默认设置下使用 330 秒。

## 第一次调用

可以让客户端先调用 `cloak_list`，新进程应返回 JSON 文本 `[]`。再用以下参数调用 `cloak_run`。先输入虚构值测试。示例只检查变量是否存在和文件能否读取。

```json
{
  "description": "确认示例变量和临时文件可用",
  "command": "test -n \"$DEMO_TOKEN\" && test -r \"$DEMO_KEY\" && printf 'ok'",
  "secrets": [
    { "name": "DEMO_TOKEN" },
    { "name": "DEMO_KEY", "kind": "file" }
  ]
}
```

浏览器会一次列出缺失的凭证。检查工作目录、执行内容及复用的名称，填入测试值后选择“提交并执行”。成功时工具同时返回 JSON 文本和同内容的 `structuredContent`。

```json
{ "exit_code": 0, "stdout": "ok", "stderr": "" }
```

选择“取消”或等到表单超时，本次命令不会启动。直接关闭浏览器标签页可能需要等到超时。命令启动后，客户端取消会触发终止与清理，已经产生的操作不会自动回滚。

## 三个工具

### `cloak_run`

| 参数 | 规则 |
| --- | --- |
| `command` / `script_path` | 二选一。短命令或已有 Bash 脚本路径。相对脚本路径按工作目录解析。 |
| `description` | 必填。说明执行目的，会显示在本机表单中。 |
| `secrets` | 必填，1–16 项。每项只有 `name` 和可选的 `kind`。不要写入值。 |
| `cwd` | 可选。默认使用服务进程的工作目录。建议明确指定绝对路径。 |
| `timeoutMs` | 可选。1–600000 毫秒，仅控制执行时间。 |

名称匹配 `^[A-Za-z_][A-Za-z0-9_]{0,63}$`，同一次调用中忽略大小写后不可重复。`PATH`、`HOME`、`BASH_ENV` 等运行环境控制名不可用。每个值必须非空，不能含 NUL。按 UTF-8 计，单项最多 64 KiB，本次合计最多 256 KiB。操作系统还可能限制环境大小。

- `kind: "env"` 是默认选项，适合单行 Token、密码。Bash 用 `"$DEMO_TOKEN"` 读取该值。
- `kind: "file"` 适合多行文本。变量 `"$DEMO_KEY"` 保存临时文件的路径。文件按 UTF-8 写入，CRLF 转为 LF，末尾缺换行时补齐。Windows 用 NTFS ACL 限制访问，POSIX 文件权限为 `0600`。每次运行结束时清理临时文件，包括非零退出、超时和可处理的取消。复用时只缓存值，再次运行会创建新文件。

已有脚本可以直接使用相同变量。下面假设 `D:/work/reviewed` 里已有你检查过的脚本。提交前请自行核对脚本内容，表单显示的是路径。

```json
{
  "description": "运行本地检查脚本",
  "cwd": "D:/work/reviewed",
  "script_path": "check.sh",
  "secrets": [{ "name": "DEMO_TOKEN", "kind": "env" }],
  "timeoutMs": 30000
}
```

检查返回的 `exit_code`。普通命令失败也会返回三字段结果。执行超时返回 `124`，`stderr` 带 `TIMEOUT`。每个进程同时只运行一个任务。工具层失败设置 `isError: true`，文本为固定错误码，例如 `INVALID_INPUT`、`BUSY`、`CANCELLED`、`PROMPT_TIMEOUT`、`BROWSER_OPEN_FAILED`、`SHELL_UNAVAILABLE`。客户端主动取消时，客户端可能直接报告请求已取消。

### `cloak_list` 和 `cloak_clear`

表单默认“仅本次”。主动选择“本次进程复用”后，新输入的值才会保存在该服务进程内存中。之后声明同名同类型凭证的命令可直接使用它，不会再次要求录入。只补填缺少的项。同名改类型前，先清除旧值。

| 调用 | 返回的 JSON 文本示例 |
| --- | --- |
| `cloak_list({})` | `[{"name":"DEMO_TOKEN","kind":"env"}]`，只含可复用名称和类型 |
| `cloak_clear({"name":"DEMO_TOKEN"})` | `{"cleared":1}`，不存在时数量为 0 |
| `cloak_clear({})` | `{"cleared":0}`，清空剩余缓存并返回删除数量 |

**复用范围是服务进程。** 客户端可能让多个聊天共用一个进程。不同信任范围请用不同进程。清除缓存不影响已经启动的命令。服务收到 stdin 结束、SIGINT 或 SIGTERM 时会取消在途任务，等待清理并清空缓存。

## 安全边界

- 凭证值只在本机表单中输入。不要粘贴到聊天、工具参数、脚本正文或 MCP 启动配置。表单临时监听 `127.0.0.1` 的随机端口，请勿分享一次性链接。注意浏览器扩展、剪贴板及系统日志可能接触敏感数据。
- 这是独立的本机执行服务，具备启动账号的权限。它不提供沙箱或远端隔离，也不控制其他工具。命令、脚本及其子进程可以复制或发送凭证。避免调试追踪、环境转储和不受信任的脚本。其他同权限进程也可能读到凭证。
- 请使用前台命令并等待子进程结束。尤其在 Windows 上，如果父进程先退出，取消或超时后仍可能有后台子进程继续运行并持有凭证。
- `stdout`、`stderr` 分别保留最多 16 KiB，超限去尾并标记 `[TRUNCATED]`。匹配的原文及常见 Base64 变体替换为 `[REDACTED:名称]`。分段泄漏、其他编码、外部日志或文件无法靠此机制全面防护。输出可能进入模型和客户端日志。
- 服务不建立持久凭证库。内存清除无法保证抹去所有运行时副本。强制杀进程、断电或文件占用可能留下临时文件，Windows 强制结束进程也可能跳过退出处理。遇到异常退出请检查系统临时目录中本次运行的 `cloak-*` 目录。

## 验证

在项目目录运行 `npm test` 会先编译，再运行测试。单独验证协议层可用以下命令。

```sh
npm run build
node --test tests/mcp.test.mjs
```

协议测试使用 SDK 的 stdio 客户端启动子进程，使用虚构值和本机回环接口模拟表单提交，无需打开真实浏览器。要检查实际桌面能否唤起浏览器，可按“第一次调用”执行一次。
