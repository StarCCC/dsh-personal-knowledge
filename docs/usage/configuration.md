# 配置与实际工具接口

## 可视化配置页

在 DSH 的 Plugins 中打开个人知识库的配置区域，或点击该插件行的配置入口。页面直接通过 DSH 的认证 Gateway 调用插件，不依赖对话或 LLM。

- **整理模型**：选择 DSH 已配置的模型，或手工填写 provider/model 精确 ID。模型列表不可用时仍可手工配置。可独立配置推理强度；模型目录提供支持的档位时使用下拉框，否则填写精确 ID。留空使用 DSH 默认规则，可能继承会话强度。高级设置包含材料数量、字符预算、超时、工具调用次数、输出上限和额外重试次数。
- **外部知识来源**：可添加 DSH 内置联网（沿用 DSH 搜索后端，包括 DeepSeek），也可添加 MCP 来源。可添加多个、调整顺序、删除；支持搜索工具、读取工具、参数字段和高级结果映射。展开工具说明查看真实 schema。服务连接和凭据先在 DSH 设置中配置，本页只绑定现有工具。仅会话可见的 MCP 工具可能不出现在页面列表，仍可填写精确名称，或由对话通过 `kb_status` 读取实际 schema。
- **保存设置**：校验通过且知识库空闲时立即生效，原文件先备份。失败保留表单草稿。模型或 MCP 是否实际可用，还需首次实际调用验证；保存不会调用模型或搜索产生费用。
- **测试来源**：展开“来源测试：填写搜索词或网页 URL”，填写公开搜索词或网页 URL，再点击对应来源的“测试搜索”/“测试正文”。使用当前草稿，无需先保存；真实调用外部服务，可能消耗额度。结果区分工具不可用、参数不匹配、服务失败、映射失败、有效空数组和正常结果，显示有效结果数、无效链接数或提取正文字符数。测试不保存配置、来源或待整理材料。修改表单或测试输入后旧报告清空。测试只访问全局工具；依赖会话或模型账号上下文的服务需在对应对话中再验收。
- **刷新模型/工具列表**：保留表单草稿。**重新读取配置**会丢弃草稿，适合处理其他页面或对话已改配置的冲突。
- **数据目录**：填写 Windows 绝对路径。复制当前知识库保留原文件、拒绝覆盖目标，复制一致数据库和当前设置；打开已有知识库采用目标自己的设置。切换前先保存或放弃表单草稿，知识库任务结束后再操作。

保存后下一次调用采用新配置；插件更新安装需要重启，但页面保存不需要。任务运行中拒绝修改，不会取消正在进行的整理。手工编辑 `settings.json` 仍需重启。

初始目录（默认 `%USERPROFILE%\.dsh-kb`，或插件行已有的 `config.dataDir`）保存 `location.json` 路径指针，重装后据此打开选定目录。原始目录请保留。切换目标不可访问、格式过新或被另一进程占用时，切换失败且当前库保持可用。重启时选定路径丢失则停止加载，避免悄悄新建空库。

复制范围是当前 `knowledge.sqlite` 和 `settings.json`；历史备份、诊断日志仍在原目录。复制失败时可能留下已完成的目标副本，请先检查，再决定打开它或换一个空目标目录。降级前请查看对应版本的兼容说明。

## 对话工具配置

可调用 `kb_status.externalTools` 获取内置与 MCP 工具的真实名称与参数，旧的 mcpTools 字段继续提供 MCP 工具；名称形如 `mcp__server__tool`。这份配置绑定 DSH 已有工具，不创建 MCP 连接。不在插件设置中放密钥。

`kb_configure` 接受完整的 `settings` 对象，不接受 JSON 字符串或局部补丁。先读取 `kb_status` 的现有设置，保留未修改字段。工具输入中的 `version` 可省略，由插件补为 1；显式提供时只能是数字 1。磁盘 `settings.json` 仍必须保留 `version: 1`。示例仅展示字段；所有 `your-*` 都必须换成实际值，`low` 也须由该模型支持：

```json
{
  "version": 1,
  "maintenance": {
    "provider": "your-provider-id",
    "model": "your-model-id",
    "batchSize": 8,
    "timeoutSeconds": 600,
    "maxToolCalls": 60,
    "maxTokens": 12000,
    "reasoningEffort": "low",
    "maxRetries": 2,
    "batchChars": 12000
  },
  "network": {
    "timeoutSeconds": 60,
    "bindings": [
      {
        "id": "primary-search",
        "searchTool": "mcp__your_search__search",
        "searchQueryKey": "query",
        "searchArgs": {},
        "resultsPath": "structuredContent.results",
        "urlKey": "url",
        "titleKey": "title",
        "snippetKey": "snippet"
      },
      {
        "id": "page-reader",
        "readTool": "mcp__your_reader__fetch",
        "readUrlKey": "url",
        "readArgs": {}
      }
    ]
  }
}
```

调用形如 `kb_configure({settings: 上述对象, expectedToken: kb_status返回的configToken})`。建议始终传入 `expectedToken`，避免覆盖并发修改。未传 token 的旧调用仍可使用，但不能防止覆盖其他页面的修改。


切换目录单独调用 `kb_configure({dataDir: "D:\\PersonalKnowledge", directoryMode: "copy", expectedToken: "实际token"})`；打开已有知识库使用 `directoryMode: "open"`。一次调用不能同时保存设置和切换目录。

- `provider/model` 是 DSH 模型路由的精确 ID。可用 `kb_status.currentModel` 辅助了解当前路由，整理模型由用户指定。DSH 子代理运行服务不可用时，整理会明确报错。
- `maxTokens` 是传给模型的单次输出上限，不等于整次任务的费用上限。另有总耗时与工具调用次数限制。实际 Token/费用由 DSH 提供方记账。
- `batchSize` 为 1..30；`timeoutSeconds` 整理为 30..3600，外部来源为 5..180；工具调用次数包含网关内部各来源转发。
- `searchQueryKey/readUrlKey` 是参数的**顶层字段名**；默认为 `query/url`。固定参数放在 `searchArgs/readArgs`。不支持嵌套参数模板或任意脚本适配。
- `resultsPath` 为返回值上用 `.` 分隔的路径，必须指向结果数组。同样支持对文本块解析后的 JSON 应用此路径，例如 MiniMax 填 organic。结果项内的 URL、标题、摘要字段用三个 `*Key` 指定，也支持点路径。
- 不配置 `resultsPath` 时，尝试返回对象或 structuredContent 的 results 数组，以及文本解码后的 results/根数组。逐块解析独立 JSON，也接受明确的 JSON 代码块；只有所有块都不能独立解析时才尝试拼接碎片。结构化结果优先，避免与重复文本结果叠加。未知说明文字或 Markdown 搜索列表仍返回 `unstructured[].rawText`，不会从任意文字中猜测结果数组。
- `contentPath` 可指定网页正文所在路径，例如 `structuredContent.markdown` 或 `data.markdown`。路径也作用于文本块解码后的 JSON。省略时识别直接的 markdown/text/content 字符串或普通文本正文；未知 JSON 对象要求配置路径，不会整体当作文章。多个 JSON 文本块映射出的正文依次合并。非文本图片/资源不会自动 OCR 或递归读取。
- 明确错误信封（例如 isError、success=false、error、非零 base_resp.status_code）和部分常见错误文本会判为失败，搜索保留其他成功来源，正文尝试下一个来源。私有错误格式、伪装成成功正文的错误页面无法全部自动识别；测试通过只代表本次参数和格式适配，不代表内容事实正确。
- 每个来源可以只有搜索、只有读取或两者都有。未点名来源时搜索汇总所有搜索来源，最多同时 3 个；按来源顺序交错排列，不因首个成功就停止。正文读取仍按顺序故障切换。传入 providerId 可限定一个来源。
- `kb_web_search` 必须带当前会话最近一次 `kb_search` 的 `localReceipt`，有效期 15 分钟，并说明联网理由。这只能保证先做过本地查询，检索词是否充分仍由模型判断。

当前实际注册 20 个 Agent 工具；配置页的 Remote 接口不会额外暴露为 Agent 工具：

| 工具 | 作用及权限 |
|---|---|
| `kb_session` | 切换 learn/review/off、自动捕获与独立的 answerReferences 回答导航开关 |
| `kb_answer_get` | 按本会话编号读取原问题和回答；number 必填，part=answer/question，offset 字符偏移，length 默认6000、最大12000 |
| `kb_answer_list` | 本会话回答目录；可选 query、limit（1..50，默认20）、offset（条目偏移） |
| `kb_status` | 数据统计、配置、MCP/内置工具 schema、整理能力检测 |
| `kb_configure` | 用户要求时修改独立模型和外部来源，或复制/打开数据目录；与页面共用校验 |
| `kb_search` | 本地关键词/别名检索，返回来源 ID、待核验问题和联网凭据 |
| `kb_read` | 正文、来源快照、关系、纠错问题；归并旧 ID 自动转到保留节点 |
| `kb_view` | 持久化层级与网络邻居；支持指定范围、深度、数量限制 |
| `kb_web_search` | 多来源搜索聚合、链接去重、摘要与正文区分保存 |
| `kb_web_read` | 受配置约束的 URL 正文读取与快照保存 |
| `kb_capture` | 保存待整理材料，有去重回执 |
| `kb_issue` | 标记知识待核验；不直接覆写正文 |
| `kb_learning_record` | 保存真实回答、提示和模型评价；有节点则绑定版本，无节点则保存 concept 和待关联证据；讲解另放 explanation |
| `kb_learning_get` | 查询学习证据，支持自适应讲解与复习 |
| `kb_maintenance_run` | 独立模型启动整理；可用 retryOf/proposalId 修复旧任务；重复调用复用运行中的任务 |
| `kb_maintenance_validate` | 仅整理子模型可用；保存草案、预检并返回错误/警告和方案 ID |
| `kb_inbox_batch` | 仅当前整理子模型可读自己的批次 |
| `kb_job` | 查看任务、每次尝试和失败原因；limit/offset 分页；按用户要求取消 |
| `kb_history` | 查看变更前后、归并原因、材料处置、模型与来源 |
| `kb_backup` | 生成 SQLite 一致快照 |

整理模型先用 `kb_maintenance_validate({plan: 完整计划})` 保存与预检，收到 errors 后修复；通过后使用 DSH 的 `structured_output({result:{proposalId: 返回ID}})` 完成，也兼容 `{result: 完整计划}`。插件最终重新验证材料处置、版本、有效来源、归并和层级，再原子提交。普通会话不能预检或任意写入正式知识。

知识模式允许 `kb_*`、DSH 的 `run_code` 工具传输和 `schedule_*` 定时任务工具。`review` 模式仍只使用本地知识；`learn` 模式可通过插件配置 `allowedTools` 额外放行只读 MCP 工具。整理子模型的权限更窄，只能查询、通过 MCP 网关核验、读取当前批次、提交结构化结果；不能修改配置、再开子代理或用普通写入工具改库。

### 学习模式额外放行工具

`dsh-personal-knowledge` 的插件配置（profile 补丁中的 `personal-knowledge.config`）支持 `allowedTools` 数组，仅在 `learn` 模式生效：

```yaml
- id: personal-knowledge
  name: dsh-personal-knowledge
  config:
    allowedTools:
      - 'mcp__tushare__*'
      - '!mcp__tushare__p_save'
      - '!mcp__tushare__p_delete'
```

- 精确名称或前缀（以 `*` 结尾）均可；以 `!` 开头表示排除，按顺序匹配、后匹配者生效。
- 放行后，对应工具会出现在学习模式的模型工具列表中，可直接调用；工具结果不会自动成为知识库来源，需要沉淀时用 `kb_capture` 并注明出处。
- 只建议放行只读查询工具。插件只负责权限放行，不验证 MCP 工具是否只读；可用 `!` 排除写操作工具，或使用只读 MCP 代理在服务端屏蔽写工具。
- 这与 `network.bindings` 不同：`bindings` 用于 `kb_web_search`/`kb_web_read` 的来源适配，`allowedTools` 是直接把工具放行给模型。
- 该字段不在知识库的 `settings.json`（那是模型和来源设置）；重装插件或更换 profile 时要保留这段配置。

## 内置联网和多源汇总

在 network.bindings 中添加 {"id":"dsh-web","searchTool":"web_search","readTool":"web_fetch"}，或使用页面按钮。插件固定以 queries 数组调用内置搜索，从 sources 数组读取链接；内置正文使用 DSH 已转换的文本，保留重定向后的 URL 和截断状态。MCP 的高级映射仅作用于 MCP 操作。

内置联网沿用 DSH 的全局搜索后端。要使用 DeepSeek，请先在 DSH 的内置联网设置中配置它；本插件不单独指定 DeepSeek 模型、端点或凭据。DSH web_search 的调用、认证和结果结构依据 [rc.3 内置搜索工具](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-rc.3/packages/web/tool-web/src/search.ts)与 [DeepSeek 搜索提供方](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-rc.3/packages/web/web-search-deepseek/README.md)。账号模式能否使用取决于发起会话的模型路由与 DSH 凭据配置，首次实际调用确认。

搜索输出中 results 是合并后的链接，每项包含 sourceIds、providerIds 和 observations（逐来源摘要）；相同 URL 去除片段后合并，保留查询参数，不做语义去重。多个搜索服务返回同一网页只算一个原始出处。插件不自动裁定观点对错，LLM 需读取正文、比较证据、解释分歧再回答。

每个来源最多处理 20 条，汇总最多返回 60 个链接；各来源交错取结果。摘要每条最多显示 1000 字符，总摘要预算 24000 字符；纯文本每来源最多 3000、总计 8000 字符。截断会标记，已保存的摘要快照可用 kb_read 获取。失败单列 failures；全部失败返回错误；取消后不接收迟到结果。超时按单个来源计算，最多同时 3 个，多个批次的总等待可能超过单源超时。


## 整理预算与恢复

- `reasoningEffort`：可选模型支持的精确强度 ID，例如 `low`、`high` 或 `off`。不是所有模型都支持这些值；留空保持 DSH 默认/继承行为。选择明确值会传给整理子代理，独立于日常对话。强度不能保证具体思考 token 数。
- `maxRetries`：0..2，默认 2。控制初次尝试之外的自动重试，适用于业务校验失败和输出上限；提供方离线等普通错误不盲目重试。多个尝试共用整个任务的超时及工具调用预算，不自动提高 maxTokens。预检中的修复也受工具预算约束。
- `batchChars`：1000..80000，默认 12000，配合 batchSize 限制材料正文体量。第一篇过长时仍单独处理，不截断原始资料。它不是 token 估算，也不包含所有查询上下文。输出超限后减少该任务材料数量，并提示精简；单篇仍可能需要手动拆分。
- `kb_job` 的 attempts 保存请求的 provider/model/maxTokens、显式强度、停止原因和失败；留空时不能仅由请求推断宿主最终强度。宿主返回用量时才记录 usage，缺失不代表零消耗。
- `succeeded` 表示该任务所选批次完成，库里可能还有其他待整理材料；查看 `kb_status.pending`。`partial` 表示所选批次仍有 deferred、未解决问题或待关联学习证据。
- 达到自动重试上限后，可以说：“读取失败任务【ID】，用 kb_maintenance_run 的 retryOf 修复它，完成后查看最终结果。”旧方案只作为草案重新交给模型，必须适配当前节点、版本和待处理材料。已成功采用的方案不能强制重放。
- 来源为 `search-result` 时表示搜索摘要，`kb_read` 读取它并不等于读过网页。新提交的 sourced 知识至少需要一个正文或用户原文来源。原库仅有摘要的旧节点保持原样，读取时通过 evidenceSummary 提示。代码不能验证来源是否真的支持所有主张。

## 整理前的学习记录

没有正式节点时，可调用 `kb_learning_record({concept:"Java GC 可达性",type:"self-report",evidence:"用户说对这个概念没有印象",explanation:"可选：本次讲解的背景"})`。也可提供明确的 captureId；插件会将本轮记录与随后自动捕获的材料关联。返回 `bindingStatus: pending` 表示证据已保存、尚未关联正式节点。

整理批次会带上待关联记录，模型使用计划中的 `learningLinks: [{recordId,nodeIds,reason}]` 显式关联一个或多个节点。无法可靠匹配则留待以后处理。原始证据不被改写；节点归并后仍能查询到历史记录。`kb_learning_get` 不传 nodeId 可查看最近记录与待关联数量。

讲解正文、用户实际表现和规范知识各有用途：evidence 保存用户回答或自述及评价依据，explanation 保存模型讲解上下文；学习关联不代表事实已核验或用户已掌握。
