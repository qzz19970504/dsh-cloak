# Cloak

Cloak 让助手用本地 Bash 运行需要凭证的任务。助手声明名称、用途和命令，你在表单里填写值。常规录入流程不把值写进聊天消息或工具参数。**请先核对命令和工作目录，再提交。脚本可以读取、复制或发送凭证。**

| 使用场景 | 离线包 | 在哪里录入 | 可复用范围 |
| --- | --- | --- | --- |
| DSH 桌面版或 Web | `dsh-cloak-0.1.3.zip` | 右侧栏的环境卡片下方 | 当前会话 |
| 其他支持 stdio 的 MCP 客户端 | `cloak-mcp-0.1.0.zip` | 本机默认浏览器 | 一个服务进程 |

两份包可独立安装，已包含 JavaScript 运行依赖。使用前可以在 PowerShell 运行 `Get-FileHash -Algorithm SHA256 ./*.zip`。单独发布的原生插件请与 `dsh-cloak-0.1.3.zip.sha256` 比对，成套发布的包请与同一目录下的 `SHA256SUMS` 比对。解压到固定目录并保留子目录结构。

## DSH 原生插件

1. 本版面向 DSH `0.3.0-rc.2`。确认 DSH 宿主所在机器有 Bash。插件用宿主提供的 Node 和 React。
2. 打开「插件」→「添加插件」→「本地目录」。选择解压后直接含 `package.json` 和 `cordis.patch.yml` 的 `dsh-cloak-0.1.3` 目录。使用源码构建时选择 `output/dsh-bundle-0.1.3`。
3. 按插件管理器的提示完成应用。如果提示刷新或重启，请先照做。在新的本机会话中请求调用 `cloak_list`，新会话应返回 `[]`。
4. `cloak_run` 只支持已启用完全访问的本机会话。受限模式会在请求输入前返回 `SANDBOX_DENIED`，远端执行目标会返回 `HOST_UNSUPPORTED`。插件不会为一次调用修改你的权限设置。不要为运行未知脚本放宽权限。

工具需要新凭证时，`❯ cloak run` 面板会从右侧滑入，通常与当前会话的环境卡片等宽，停在卡片下方。空间不足时，面板会移到卡片旁或聊天输入框上方。面板跟随 DSH 的明暗主题。

1. 先读任务说明。展开命令摘要，核对完整命令或脚本路径及工作目录。右上角倒计时表示本次请求的剩余时间。
2. 沿左侧引导线找到 `?` 后的凭证名称。确认焦点在相应的输入行，再粘贴。点击眼睛图标可切换显示与隐藏。
3. 方括号标出当前有效期，默认选中「仅本次」。更改有效期只影响新录入的凭证。点击「切换期限」可将焦点移至选中项。
4. 提交后，面板收到确认会短暂显示「已提交」。这表示 Cloak 已接收凭证。请查看工具返回的 `exit_code` 判断命令是否成功。

| 面板内的操作 | 按键 |
| --- | --- |
| 切换焦点 | `Tab` 或 `Shift+Tab` |
| 更改新凭证的有效期 | 焦点在选项组时按 `←` 或 `→` |
| 提交整张表单 | 在单行凭证框按 `Enter`，或选择「提交」 |
| 在多行文件框中换行 | `Enter` |
| 取消请求 | `Esc`，或选择「取消」 |

提交、取消或切换会话会清空面板输入。切换会话时，原请求仍可能在倒计时。

### 更新、回滚和卸载

插件管理器可能链接本地目录。请保留正在使用的目录。插件变更会影响同一配置档下的其他会话。先结束运行中的任务，并在各会话用 `cloak_clear` 清除缓存。

- **更新**。将新版解压到新目录。通过插件管理器移除旧包，再添加新版。按提示刷新或重启。
- **回滚**。移除新版，重新添加保留的 `dsh-cloak-0.1.2` 目录。也可以重新解压对应 ZIP 后安装。更早的 0.1.0 和 0.1.1 遇到自动补齐的空字符串可能返回 `INVALID_INPUT`。独立 MCP 继续使用 0.1.0。
- **卸载**。通过插件管理器移除插件，按提示完成应用，再删除不需要的安装目录。

## 独立 MCP

需要 Node.js 22.14 或更新版本、Bash 和可打开默认浏览器的本地桌面。浏览器和服务都要能够访问同一个 `127.0.0.1`。无桌面主机、容器和远程会话可能无法录入。

在客户端新增一个 stdio 服务。下面示例适用于读取 `mcpServers` 的客户端。将路径改为本地实际解压路径。

```json
{
  "mcpServers": {
    "cloak": {
      "command": "node",
      "args": ["D:/Tools/cloak-mcp-0.1.0/dist/index.js"]
    }
  }
}
```

如客户端找不到 `node`，请填写 Node 可执行文件的绝对路径。手动启动时，进程会静默等待 MCP 消息。标准输出只传输协议消息。表单最多等待 180 秒，Bash 默认最多运行 120 秒。客户端调用超时建议大于两者之和，例如 330 秒。自定义执行上限时请相应增加客户端超时。

更新时先停止旧服务，解压新版，替换该服务的入口路径并重连。卸载时停止服务，删除这一条服务配置，再移除解压目录。服务在收到标准输入结束、SIGINT 或 SIGTERM 后会尝试取消在途任务并清理缓存。直接关闭浏览器标签页可能仍需等待超时。

## 用虚构值试一次

可以直接让助手执行下面这项检查。只在表单中填虚构值，例如单行文本 `demo-123` 和两行测试文本。

> 请调用 cloak_run 检查 DEMO_TOKEN 环境变量和 DEMO_KEY 临时文件是否可用。只检查存在性，输出 ok。凭证由我在表单中填写。

对应的工具参数如下。

```json
{
  "description": "检查示例变量和临时文件",
  "command": "test -n \"$DEMO_TOKEN\" && test -r \"$DEMO_KEY\" && printf ok",
  "secrets": [
    { "name": "DEMO_TOKEN" },
    { "name": "DEMO_KEY", "kind": "file" }
  ]
}
```

保持「仅本次」，在 DSH 选择「提交」，在独立 MCP 选择「提交并执行」。预期得到 `{"exit_code":0,"stdout":"ok","stderr":""}`。再次调用 `cloak_list` 应为 `[]`。如果想检查复用，可再试一次并选择 15 分钟（DSH 显示 `15m`），然后让助手调用 `cloak_list` 和 `cloak_clear`。取消或等待表单超时不会启动命令。命令启动后的取消或清除缓存无法回滚已发生的操作。

## 工具与复用规则

| `cloak_run` 参数 | 规则 |
| --- | --- |
| `description` | 必填。显示在表单中的任务说明。 |
| `command` / `script_path` | 二选一。本地命令或已有 Bash 脚本路径。相对路径按工作目录解析。表单仅显示脚本路径，需自行核对内容。 |
| `secrets` | 1–16 项。每项只有 `name` 和可选的 `kind`，不要传入值。 |
| `cwd` | 可选。DSH 默认使用当前会话目录，独立 MCP 默认使用服务进程目录。 |
| `timeoutMs` | 仅控制 Bash 执行时间，范围为 1–600000 毫秒，默认 120000。 |

**自 DSH 原生版 0.1.2 起**，插件兼容严格工具调用自动补齐的空字符串。传入 `command` 时，`"script_path": ""` 等同于省略脚本路径。传入 `script_path` 时，`"command": ""` 同理。`"cwd": ""` 使用当前会话目录。只有精确的 `""` 生效，空格和 `null` 仍会报错。独立 MCP 请直接省略未使用的可选字段。

名称匹配 `^[A-Za-z_][A-Za-z0-9_]{0,63}$`。一次调用中的名称忽略大小写后必须唯一。`PATH`、`HOME`、`BASH_ENV` 等控制名不可用。按 UTF-8 计算，单项最多 64 KiB，包含复用项在内合计最多 256 KiB。不能为空或含 NUL。操作系统可能有更严格的环境大小限制。

- `env` 是默认类型，适用于单行文本。Bash 用 `"$DEMO_TOKEN"` 读取值。
- `file` 接受多行文本。变量 `"$DEMO_KEY"` 保存临时文件的路径。文件以 UTF-8 写入，CRLF 转为 LF，末尾缺换行时补齐。Windows 使用 NTFS ACL，POSIX 权限为 `0600`。每次运行创建新文件，并在结束、超时或可处理的取消后清理。

默认「仅本次」。限时选项为 15 分钟和 1 小时，从录入时计算，命中缓存不会续期。长期选择在 DSH 内仅限当前会话，宿主释放该会话或进程退出时结束。独立 MCP 的「本次进程复用」可能覆盖多段聊天。不同信任范围请使用不同的服务进程。

**所有名称都命中缓存时，命令可以直接启动，不会再弹出录入表单。** 新选择只影响本次新增项。缓存不会因命令失败自动清除。清除或过期会取消依赖对应凭证且尚在等待的表单，已启动的命令不受影响。要替换值或切换类型，先清除旧条目。

| 调用 | 结果示例 |
| --- | --- |
| `cloak_list({})` | `[{"name":"DEMO_TOKEN","kind":"env"}]`，只列出可复用的名称和类型 |
| `cloak_clear({"name":"DEMO_TOKEN"})` | `{"cleared":1}`，未找到则数量为 0 |
| `cloak_clear({})` | `{"cleared":0}`，清空当前范围内的缓存，返回清除数量 |

### 常见问题

- **反复返回 `INVALID_INPUT`**。先检查插件版本，再核对参数。`command` 和 `script_path` 必须恰好有一项有效。检查 `description`、凭证名称、类型和超时范围。修正后再试，避免原样重复调用。
- **找不到 Bash**。Windows 首选已准备好的 Niubash，然后查找 Git Bash。macOS 和 Linux 使用本机 Bash。可在宿主启动环境设置 `CLOAK_SHELL`，仅填写可信 Bash 可执行文件的绝对路径，不加参数。避开 WindowsApps 中的 WSL 别名。找不到可用程序会返回 `SHELL_UNAVAILABLE`。
- **脚本没有成功**。请先看 `exit_code`。命令普通失败仍有三字段结果。超时为 `124`，`stderr` 包含 `[TIMEOUT]`。工具层失败使用固定错误码，例如 `INVALID_INPUT`、`KIND_MISMATCH`、`BUSY`、`CANCELLED`、`PROMPT_TIMEOUT`。同一 DSH 会话或同一 MCP 进程一次只接受一个运行请求。
- **没出现表单**。确认工具名称、权限、当前会话和缓存状态。独立 MCP 若返回 `BROWSER_OPEN_FAILED`，请检查默认浏览器和本地桌面。不要分享一次性表单链接。

## 安全边界

仅在可信客户端、宿主、会话和脚本中输入凭证。不要把值写进聊天、工具参数、启动配置或脚本正文。表单和宿主都能接触输入，其他同权限进程、扩展、剪贴板和系统日志也可能接触这些值。使用权限小、有效期短的凭证。

- Cloak 运行本机 Bash，不会改写普通工具调用，也不会自动将凭证转发给远端。独立 MCP 具有服务账号的本机权限。
- 两个输出流各限制 16 KiB，超限标记 `[TRUNCATED]`。匹配的原文及常见 Base64 形式会替换为 `[REDACTED:名称]`。截断片段、自定义编码、外部日志和文件可能漏过。短值也可能误伤普通输出。返回内容可能进入模型和会话日志。
- 避免 `set -x`、环境转储和脱离前台的子进程。父进程退出后，后台程序仍可能持有凭证，尤其在 Windows 上。强制终止、断电或文件占用可能留下临时文件。异常退出后请核对本次运行的系统临时目录。内存清理也无法保证抹去所有运行时副本。

## 从源码构建与验证

以下命令在源码根目录执行。运行离线包不需要执行这些命令。

```sh
npm ci --ignore-scripts
npm test
npm run build:dsh
npm run test:release
npm run release:dsh
```

`npm test` 会编译到根目录的 `dist` 并运行本机测试。发布和发布验证还需要 `python` 指向 Python 3.10 或更新版。归档只用 Python 标准库。

| 命令 | 结果 |
| --- | --- |
| `npm run build:dsh` | 直接从源码生成可安装的 `output/dsh-bundle-0.1.3`，保留原有 `dist` 和旧版插件目录。 |
| `npm run test:release` | 在临时目录重复打包，比对摘要，解压检查两个入口，验证空字符串兼容性与旧包保留情况。 |
| `npm run release:dsh` | 在 `output/release` 生成 `dsh-cloak-0.1.3.zip` 和 `dsh-cloak-0.1.3.zip.sha256`，保留旧版归档及其校验清单。 |
| `npm run release` | 如需同时重建两份包，在 `output/release/dsh-0.1.3_mcp-0.1.0` 生成两份 ZIP 和 `SHA256SUMS`。 |

真实 DSH 验收使用单独的临时工作目录、`DSH_HOME` 和本地测试模型。只输入虚构值。下面命令中的 `<DSH CLI>` 需替换为绝对路径，Windows 使用安装包提供的 `dsh.cmd`。

- 运行 `node tests/dsh/headless.mjs "<DSH CLI>"` 验证 stdio。每次等待提示后依次输入 `list`、`redact`、`list`、`nonzero`、`cancel`、`clear`、`list`、`finish`。
- Web 验收需要本机已有可离线启动的 `@playwright/cli` 和浏览器。先执行 `npm run build:dsh`。运行 `node tests/dsh/web.mjs "<DSH CLI>"`，使用独立的 Playwright 会话 `cloak-side`。在默认的 `Cloak sidebar test` 模型下发送 `cloak-list`、`cloak-test`、`cloak-multi` 或 `cloak-clear`。这一路径运行正式 Host，受限会话应拒绝执行。
- 在上述 Web 实例的新会话中发送 `cloak-strict`，测试模型会为有效命令补齐空的 `script_path` 和 `cwd`。本机完全访问模式下应出现凭证面板。选择「取消」会得到 `CLOAK_WEB_CANCELLED`，仅填虚构值并提交会得到 `CLOAK_WEB_OK`。受限模式下预期为 `CLOAK_WEB_SANDBOX_DENIED`。

### 预览命令行问答面板

先执行 `npm run build:dsh`。在源码目录运行 `node tests/dsh/web.mjs "<DSH CLI>" --preview`，进入本地测试模型 `Cloak sidebar test` 的会话。预览使用同一客户端和提交接口，仅在临时副本中收集提交状态。它不会执行显示的 Bash 命令，也不会缓存凭证。

1. 发送 `cloak-preview`。确认面板显示「检查密码长度是否达到 8 位」和 `TEST_PASSWORD`。展开摘要可核对 Bash 命令。输入虚构值 `demo-123`，按 `Enter` 提交。预期得到 `CLOAK_WEB_SUBMITTED`。
2. 发送 `cloak-preview-multi`。确认面板显示 `DEMO_API_KEY` 和 `DEMO_CERT`。在文件框按 `Enter` 应换行。按 `Esc` 取消，预期得到 `CLOAK_WEB_CANCELLED`。
3. 在启动终端输入 `stop` 关闭测试实例。测试夹具只随源码提供。
