# MiniMax MCP 配置（Windows DSH 0.2.1-rc.3）

需要知识库插件 0.3.1 或更高版本。0.3.0 对文本块 JSON 的 resultsPath 映射存在缺陷，会把 MiniMax 结果作为未结构化文本返回。

## 1. 安装 uvx

在运行 DSH 的电脑上安装 uv。MiniMax 官方 Windows 安装命令：

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

重新打开 PowerShell，执行 `(Get-Command uvx).Source`，记下返回的 uvx.exe 绝对路径。桌面进程未更新 PATH 时，配置绝对路径可避免 `spawn uvx ENOENT`。

## 2. 在 DSH 添加 MCP 客户端

配置宿主级 MCP 客户端，让学习和整理会话都能使用。以下是 DSH 插件配置格式，不是 Claude 的 mcpServers 格式：

```yaml
- id: mcp-minimax
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: minimax
    transport: stdio
    command: 'C:\Users\你的用户名\.local\bin\uvx.exe'
    args: ['minimax-coding-plan-mcp']
    env:
      MINIMAX_API_KEY: '在本机填写你的 M Plan 订阅 Key'
      MINIMAX_API_HOST: 'https://api.minimax.cn'
```

command 替换为实际查询到的路径。密钥只填在 DSH 本机的 MCP 环境变量配置中；不用发给助手，也不填到知识库 settings.json 中。本文按用户提供的中国站官方文档使用 https://api.minimax.cn。

若让 DSH 协助添加配置，在普通对话中操作；知识库模式限制其他插件管理工具，可先调用 kb_session off。连接完成后，通过 kb_status 确认工具名。serverName 为 minimax 时，预期为 mcp__minimax__web_search；名称以实际发现结果为准。

## 3. 在知识库配置页添加 MCP 来源

| 字段 | 值 |
|---|---|
| 来源名称 | minimax |
| 搜索工具 | mcp__minimax__web_search |
| 正文读取工具 | 留空 |
| 搜索词参数名 | query |
| 搜索固定参数 | {} |
| 结果数组路径 | organic |
| 结果 URL 字段 | link |
| 结果标题字段 | title |
| 结果摘要字段 | snippet |

结果数组路径针对文本块解码后的 JSON。不要填写 content.0.text.organic，因为 text 在解码前是字符串。URL 参数名、正文路径和读取固定参数无需修改。

MiniMax 这项能力提供搜索结果；网页正文可由另一个 MCP 来源或 DSH 内置 web_fetch 读取。如果希望只用 MiniMax 搜索，可添加 DSH 内置联网后清空该来源的搜索工具，仅保留 web_fetch。保留其 web_search 则会和 MiniMax 一起搜索并聚合。

可先在配置页展开“来源测试”，填写公开搜索词，再点击此来源的“测试搜索”。应显示有效结果数或有效空结果，不应显示需要映射。测试使用草稿且不入库。MiniMax 没有正文工具；测试正文时，请在配置了 web_fetch 的来源卡片点击“测试正文”。

保存后，让 DSH 执行：

```text
进入知识库学习模式。先调用 kb_search 查询“Java 虚拟线程”。
再调用 kb_web_search，providerId 指定 minimax，使用刚才的 localReceipt，
联网理由是核验公开资料。检查返回结果是否包含链接、摘要和 sourceId。
如果失败，报告实际错误，不修改配置。
```

如返回 unstructured 和 needsMapping，检查插件版本与 organic/link 映射；如有鉴权错误，检查 M Plan Key 和 API Host；如工具不存在，检查 MCP 连接与实际 serverName。

## 依据与验证范围

- [MiniMax 官方接入文档](https://platform.minimax.cn/docs/m-plan/mcp-guide)：M Plan Key、uvx、启动包及中国站 API Host。
- [MiniMax 官方 MCP 实现](https://github.com/MiniMax-AI/MiniMax-Coding-Plan-MCP/blob/main/minimax_mcp/server.py)：query 输入，TextContent 中的 JSON、organic/link/title/snippet 输出。
- [DSH rc.3 MCP 客户端](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-rc.3/packages/mcp/mcp-client/README.zh.md)：stdio 配置和工具命名。

插件已使用相同结果结构做本地回归测试；未使用你的 Key 调用真实 MiniMax 服务。
