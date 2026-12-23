> 历史设计与调研资料；当前实现与使用方法以[配置指南](../usage/configuration.md)为准，发布变化见[版本记录](../changelog/README.md)。

# DSH 个人知识与学习系统：设计研究

> 2026-10-25 复核：本文第 3—6 节保留为早期候选方案。Markdown 主存储、独立可理解条目和必需插件清单尚未定案；新增问题要求比较内容与解释分离、上下文依赖及数据库统一管理路线。参见[表达风格与自适应讲解研究](D:/project/kb/docs/research/adaptive-explanations-and-answer-style.md)。

研究日期：2026-10-24（Asia/Shanghai）。范围：多个知识领域、公开资料、云端模型；本轮仅研究公开官方文档、项目作者文档和核心源码。没有安装插件、部署服务、扫码登录、调用模型或发送消息。下文区分“官方确认”“社区声明/源码观察”和“建议设计”。在线 `master/main` 文档可能领先已发布版本，部署前应固定版本重新核对。

## 1. 手机入口：可行方案与事实边界

建议采用“一台常驻主机上的 DSH 和同一个知识库，手机提供入口”。手机网页、微信等入口共享知识库，但不必把所有主题塞进同一条无限增长的聊天。常驻主机可以是个人长期在线电脑、小主机或服务器；具体选择属于部署设计。

### 1.1 已核实的来源

| 项目 | 核实结论 | 一手来源与证据级别 |
| --- | --- | --- |
| DSH Web | 官方已有浏览器聊天、会话历史、远程访问及 TLS/反向代理配置；并非必须开发原生手机 App。手机窄屏交互质量未在本次实测。 | [Web app README](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/README.md)，官方文档 |
| 远程部署 | `--public-url` 声明外部地址，不创建网络隧道；反代要保留 Host、转发 WebSocket、处理路径和 cookie；需要配置可信主机并保留认证。 | [公开部署指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/public-deployments.md)，官方文档 |
| Web 认证 | 启动 URL token 换取签名 cookie；所有 Host RPC/WebSocket 都需认证。Host/Origin 检查不等同身份认证。当前文档允许 browser/API Peer，但不能假定任意 Bearer token 可直接调用。 | [Connection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/README.md)，官方文档 |
| 同一 Host 会话 | Session Controller 提供创建、恢复、提示、历史与 follow；同一 `requestId` 重试可返回原始接受结果而不再次插入消息。 | [Session Controller](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/session-controller/README.md)，官方文档 |
| SDK | Python SDK 管理它启动的 stdio 运行时；Web 是另一种 CLI application，不能把 SDK 教程理解为直接附着现有 Web 进程。 | [Python SDK](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/python-sdk.md)，官方文档 |
| SDK 事件 | 官方 stdio SDK server 能以 session ID 驱动会话，发送事件与状态通知，也有恢复方法。它是本机进程协议，不是天然可供手机直连的公网 API。 | [SDK server](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/server/README.md)，官方文档 |
| DSH ACP | 当前官方 ACP 支持持久会话的新建、列举、恢复、关闭与语义更新；定位于自动化，省略 DSH 专有界面和部分交互能力。 | [ACP](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md)，官方文档 |
| 微信平台接入 | 腾讯维护 `openclaw-weixin`，使用扫码登录及长轮询，OpenClaw 文档声明私聊/媒体；未宣称群聊。它不是公众号、企微或小程序接口。 | [腾讯项目](https://github.com/Tencent/openclaw-weixin)、[OpenClaw 微信文档](https://docs.openclaw.ai/channels/wechat)，平台方源码/宿主方文档 |
| 飞书接入 | 飞书官方 Node SDK 提供主动 WebSocket 长连接，无需提供公网回调地址；平台重投递意味着接入层需要去重。 | [飞书官方 SDK](https://github.com/larksuite/node-sdk#subscribing-to-events-using-long-connection-mode)、[事件说明](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/event-subscription-guide/event-subscriptions)，官方文档 |
| Telegram 接入 | 官方 Bot API 支持长轮询或 webhook，两者互斥；update ID 可用于去重。服务端未接收更新最长保留 24 小时，不能保证永久离线收件。 | [Telegram Bot API](https://core.telegram.org/bots/api#getting-updates)，官方文档 |

### 1.2 手机方案比较

以下工作量和优先级是结合上述事实作出的设计判断，不是实测排名。

| 方案 | 体验 | 需要新增的东西 | 建议 |
| --- | --- | --- | --- |
| 手机浏览器 → 私有网络/HTTPS → 原生 DSH Web | 直接继续现有会话，容易看来源、长答案、知识页面 | 常驻运行与网络接入配置；可能需要轻量窄屏调整 | 第一条应验证的路径，减少渠道层变量 |
| 手机 PWA/专用页面 → 同一个 DSH Host | 更适合短问答、复习卡片和知识导航 | 前端、设备认证、连接恢复；可评估社区项目 | 原生 Web 在真机上不顺手时再做 |
| 微信 → iLink 适配器 → DSH | 进入频率低成本，适合快速提问及结果通知 | 适配器或社区桥加固；持久收件/发件、会话绑定、权限 | 若微信是日常入口，值得作为主聊天入口；复杂知识浏览仍跳网页 |
| 飞书 → 官方 SDK 长连接 → DSH | 可用机器人与卡片；不需要开放本机回调端口 | 应用/机器人配置与 DSH 会话桥；需核对可用范围 | 接受飞书作为个人入口时是合理选择 |
| Telegram → Bot API → DSH | 简单机器人交互；长轮询不需要公开回调端口 | Bot token、会话桥、队列；需先确认自己网络可达 | 已日常使用 Telegram 时再选 |
| 微信等 → OpenClaw → ACPX → DSH | 复用 OpenClaw 的多渠道能力 | 多运行时配置、ACP 适配、知识及会话归属规则 | 已使用 OpenClaw 或明确需要多渠道时考虑；单一微信入口不必增加这一层 |

私有网络与 HTTPS 是部署方式建议；本次没有评估某一隧道厂商或验证其在用户网络的可达性。局域网 URL 只能覆盖局域网，不能直接等同“随时随地”。公网 Web 也不自动解决后台在线问题。

### 1.3 社区实现：可借鉴，但不能当作已验收产品

**Ox2g/dsh-plugin-wechat：最值得作为直连桥代码候选核验。** 项目作者说明它复用腾讯 iLink 协议层，替换为 DSH 适配器，可加入 Web profile；文本已接入，媒体链路未完整接入。它不是 DeepSeek 官方微信插件。[项目 README](https://github.com/Ox2g/dsh-plugin-wechat)

核心源码观察：使用同进程 `ctx.agents`，按微信 account + peer 生成稳定 session ID；新建时设置 cwd；已存活 Agent 复用，同一会话串行处理，`followup` 后等空闲收集最终文本。因此没有证据表明它每条消息重新启动 DSH。当前源码有检测持久化后 `resume` 的路径，README 的“仅进程内连续”描述较旧；不能仅按 README 承诺或否定跨重启恢复。[AgentRuntime 源码](https://github.com/Ox2g/dsh-plugin-wechat/blob/master/src/dsh/agent-runtime.ts)

桥接源码中长轮询与单条消息执行分开，能够继续接收审批/追问回复；轮询游标在内存，发送失败记录日志。所审查文件未见持久 inbox/outbox 或以平台消息 ID 为键的持久去重。已有工具反馈不等于完整 token 流；最终答复路径等待 Agent 空闲。应补充“断网、重复投递、进程重启、回复失败、会话切换”验证。[微信桥源码](https://github.com/Ox2g/dsh-plugin-wechat/blob/master/src/bridge/weixin-bridge.ts)

**Culeot/dsh-wechat-bot：设置面板候选，证据不足以立即推荐安装。** README 声明独立 bridge 复用 DSH Web 会话 API、支持 owner-only 和工作目录配置；但是仓库首页与本次尝试的 `weixin-bot/bridge.js` 路径未取得该独立转发器源码，不能核实完整链路、持久会话或异步恢复。这里只记录作者声明。[项目 README](https://github.com/Culeot/dsh-wechat-bot)

**guoyihub/deepseek-harness-mobile：PWA 候选。** 作者提供 QR 配对、任务/会话浏览及手机界面，Host 仍在电脑上。项目以 monorepo 内的 Host/Client/App 组合实现，文档带开发服务器代理与隧道用法。不能直接视作一个适用于当前所有 DSH 版本的即装插件；生产构建、设备撤销、上游兼容需验证。[项目 README](https://github.com/guoyihub/deepseek-harness-mobile/blob/main/README.en.md)

**BeAChanger/dsh-openclaw-acp：确有社区桥，而非凭空设想。** 包装官方 DSH ACP 与 OpenClaw ACPX；作者测试范围为指定旧版本的协议握手和新建会话，没有模型或微信真实交付验收。其 README 的 ACP 能力限制基于旧版本，已与当前官方 ACP 文档有差异，不能拿旧限制描述今天的所有 DSH；也不能未经适配便使用最新版所有组件。[社区桥](https://github.com/BeAChanger/dsh-openclaw-acp)、[当前官方 ACP](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md)

**飞书社区也有候选，质量与会话语义差异明显。** `icanotcode/dsh-feishu-bot` 作者明确每条文本创建独立会话、未支持按聊天持续多轮、去重仅内存，且未完成真实收发验收，因此该版本不直接满足本项目的持续学习要求。不能看到“已有机器人插件”就省略验收。[作者说明](https://github.com/deepseek-ai/deepseek-harness/discussions/6650)

微信名称应准确：此处研究的是个人在微信里与 iLink Bot 交互，不能推导出任意个人微信账号代管、任意群聊天监听能力。公众号、企微、小程序是其他入口，本轮不作已验证推荐。OpenClaw 的腾讯渠道有版本相关配对行为说明，若采用应按当时版本确认允许的发送者，不依赖插件名称判断访问控制正确。[OpenClaw 微信文档](https://docs.openclaw.ai/channels/wechat)

## 2. 推荐的接入边界（设计建议）

```text
手机浏览器 ───────────────────────┐
微信/飞书 → 渠道适配器 → 持久消息队列 ├→ 同一 DSH Host / 知识 Agent → 同一知识核心服务
轻量移动页 ───────────────────────┘
```

这里“同一个”是数据与服务归属，不要求手机永远复用一条聊天。主题会话可以独立，长期知识与学习记录共用。

1. **接入插件只负责传输与会话。** 接收用户输入、检验发送者、持久收件、找到会话、提交消息、观察执行状态、发回答案与知识页链接。知识的拆分、合并、来源判定不放在微信插件里。
2. **复用现有 Web Host 优先。** 同进程渠道插件或经过认证的 Host 客户端都可设计；只需一个渠道时，优先评估前者。不要每条消息启动临时 headless 命令。若选 SDK/ACP 架构，则应明确由常驻服务拥有该运行时，不能默认为附着现有桌面 Web。
3. **部署在线语义。** 主机/DSH 关机或睡眠时不执行。客户端断网后能否补看结果，与主机任务能否继续是两件事。只对已持久接收的消息承诺恢复处理；未到达自有收件箱的消息受平台保留和重投递策略约束。
4. **任务语义。** 请求有 `received / queued / running / waiting_user / completed / failed` 状态。耗时任务先确认已收件，再更新关键进度，最终答复写入发件箱后发送。浏览器关闭不应主动取消任务；取消需显式指向任务 ID。
5. **身份与会话映射。** 平台已验证的 account/channel/user/chat/thread → 内部用户 ID、DSH session ID、固定知识工作区。映射持久化；“新主题”“继续上次”显式改变绑定。正文不能自行指定任意路径或冒充 owner。初版仅允许本人，避免群聊歧义。
6. **重试与去重。** 收件以平台消息 ID 建唯一键；向 Host 提交使用稳定 request ID。知识修改带 operation ID 与期望版本。发送失败只重试投递已有结果，不重跑研究或重复建节点。若平台发送接口不提供可验证幂等性，则不承诺绝对只投递一次。
7. **并发与回溯。** 同一会话串行/受控排队；不同主题可并行。知识写入经同一核心服务检查版本，不让多个 DSH 进程同时直接编辑相同会话日志与文件。
8. **权限保持简单。** 日常学习 Agent 只需公开网络读取、知识查询/修改与学习工具；开发插件的创造模式与日常知识会话分开预设。远程入口仍应验身份，因为它可能花费 API 额度和执行工具；这与材料是否公开是不同问题。

### 最小验收

- 同一问题在手机开始，电脑能看到同一会话与知识更新。
- 手机新开另一个主题会话，仍能查询已有知识，不混淆两段对话。
- 重复投递同一消息，不重复发起模型任务/创建知识条目。
- 回复时网络中断，再连接后能找回结果；发送失败不会重做知识写入。
- DSH 重启后，已接受任务与会话有明确恢复/失败状态，不静默丢失。
- 本人之外发送者不能执行知识工具；需要用户回答的追问在手机可完成。
- 在实际手机验证长答案、来源链接、键盘、滚动、重连；本轮尚未进行。

## 3. 知识粒度与存储：建议方案（设计判断，尚未实现）

### 分开四个层次

| 层次 | 推荐粒度 | 是否对应一个 Markdown 文件 |
| --- | --- | --- |
| 主题 / 学习路径 | 组织一组知识，解释学习范围和顺序 | 可生成导航页，内容主要是引用与导读 |
| 知识条目 | 一个能独立解释、引用、修正、复习的概念、问题、论证或方法 | 默认一个条目一个文件 |
| 论断与证据 | 条目中的具体结论、适用条件、出处与争议 | 默认作为条目内有稳定标识的内容块，不必拆文件 |
| 检索片段 | 为检索和上下文预算划出的片段 | 派生索引，不能决定知识组织粒度 |

粒度由语义边界和实际复用需求决定，不按固定字数或每次对话机械建文件。Andy Matuschak 关于 atomic notes 的原始笔记也强调：围绕一个完整主题组织，同时避免过宽和过碎；这是设计参考，不是唯一标准或自动整理效果的实验证明。
来源：https://notes.andymatuschak.org/zNUaiGAXp21eorsER1Jm9yU

推荐规则：
- 一份条目可以包括定义、解释、例子、边界、来源与自测问题。
- 同一概念的新解释、证据或案例优先更新原条目。
- 两部分可独立提问、独立复习，或适用范围与证据体系明显不同，才考虑拆分。
- 拆开后必须反复互相引用才能理解的内容，考虑合并。
- 同名不等于同义。不同学科中名称相同的概念先区分作用域，再判断定义关系或类比关系。
- 拆分保留旧条目的导航和旧 ID；合并保留旧 ID 到保留条目的重定向。复习记录、引用与来源不能随重构丢失。

### 文件目录、知识网络、导航树各有职责

上一轮讨论出现过两种存储权威方案：SQLite 为主加 Markdown 导出，以及 Markdown 为主加 SQLite 索引。本轮为方便直接阅读、迁移和编辑笔记，建议明确采用后者，但不能把整个数据库当作可删除缓存。

- Markdown：知识正文、稳定 ID、标题、别名、适用条件及正文来源引用。
- SQLite 派生表：内容定位、全文/语义检索索引、可重建的导航缓存。
- SQLite 持久表：关系与依据、整理决策、用户结构偏好、复习记录、任务与版本历史。需和 Markdown 一起备份。
- 文件采用稳定 ID 定位；标题、显示分类和学习路径变化不要求搬动文件。
- 知识网络表达明确类型的关系。相似度只是寻找候选关系的方法，不能证明因果、前置或支持关系。
- 导航树是网络上按“系统学习 / 当前目标 / 近期薄弱点”等目的生成的视图。同一条目可出现在多棵树中，文件只保留一份。
- 学习大纲必须区分“计划覆盖”和“已有证据与内容”，不把空的建议节点显示成已积累知识。

所有修改通过同一个知识服务；模型提交结构化变更，不任意移动或覆写文件。实现时需要旧版本校验、写入日志与失败恢复，处理 Markdown 写入和 SQLite 提交无法天然跨介质原子提交的问题。不要承诺仅靠 SQLite 事务就保护文件和数据库的一致性。

## 4. 自动组织：将日常整理交给系统（建议方案）

用户负责表达学习目的、指出理解不合适或结构不顺手之处；不需要预先制定完备分类，也不需要逐条审核标签。

一次资料导入或一个有实质内容的讨论阶段结束后，执行受限的整理任务：
1. 保存来源与讨论出处，识别值得长期维护的概念、论断、案例和未解决问题。
2. 通过标题、别名、检索与关联邻居匹配已有条目。
3. 形成新增、补充、合并、拆分、建立关系的局部变更方案，同时给出理由。
4. 校验来源绑定、ID 有效性、版本冲突、关系类型、重复和必要的层级约束。模型对自己的“信心分”不能代替证据。
5. 自动提交可恢复且依据充分的局部变更；依据不足的事实或关系保存为待核验，事实争议由系统继续查证并保留不同解释。
6. 只更新受影响的导航视图，保留用户固定的结构与别名；不因一篇新资料全库改名改目录。
7. 简洁告知新增、更新、关联及待解决事项，支持一句话撤销或纠正。将用户的纠正保存为后续整理约束。

后台维护检查重复、孤立条目、无来源关系、失效引用、超范围条目、已过时内容；按任务预算渐进处理。语义图允许某些环，但“先修顺序”和树视图要分别检查不合理环或多父节点的展示规则。

设计目标是可解释、可恢复、可纠正的默认自动整理；不声称能自动推导唯一正确的跨学科分类。仅在学习偏好或目标无法从对话判断时询问用户，避免把事实核验和整理劳动转回用户。

## 5. 插件与技能边界：拟议开发清单

以下名称是本项目的拟议名称，不是已验证可安装的现有产品。逻辑模块可以先放在同一个仓库和安装包中，无需每个模块配一个 Agent 或独立服务器。

| 模块 | 交付形式 | 责任 | 第一版定位 |
| --- | --- | --- | --- |
| knowledge-core | DSH 代码插件 / 统一知识服务 | Markdown 与数据库、稳定 ID、检索、来源、关系、版本、学习记录、导出备份 | 必需 |
| knowledge-curator | 整理插件，带任务状态和技能 | 候选提取、术语归一、去重、拆分合并、关系提议、导航更新、维护检查 | 必需，核心差异 |
| learning-coach | 技能包，调用 core 中的持久工具 | 学习目标、解释、追问、练习、复习安排、阶段回顾；学科策略可配置 | 必需，无需独立教学服务器 |
| channel-adapter | 复用或适配社区渠道插件；必要时自研 | 手机消息身份、DSH 会话/工作区映射、消息去重、回传、异步任务与状态 | Web 入口无需；微信等入口按需要 |
| knowledge-view | core 的界面模块，后续可独立插件 | 主题树、当前条目附近关系图、来源、待复习和变更历史 | 可后置 |

core 可对外提供 search / read / apply_changes / get_view / undo / review_due / record_attempt 等本项目接口；这些是设计名，不是 DSH 已有 API。curator、learning 和 UI 均通过 core 操作知识，不各自直写同一目录。

现有 DSH 的模型调用、搜索/网页获取、会话、技能加载和定时能力优先复用；是否可用须检查目标安装版本和配置。DSH 官方支持插件提供服务、其他插件通过依赖消费，以及将服务能力包装成模型工具。官方也明确角色可同包，仅在独立演进有必要时拆包。
来源：
- https://deepseek-harness.github.io/deepseek-harness/en/develop/framework/service
- https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/tool
- https://deepseek-harness.github.io/deepseek-harness/en/develop/practice/
- https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/skills

## 6. 建议验证顺序与验收

1. 在常驻 DSH 上，用手机 Web 完成提问、查看结果、重新进入同一会话，检验最小接入链路。
2. 交付 core + curator + learning 技能的窄范围完整流程。选择至少两个领域的少量公开资料与问题；用户不建目录，由系统整理。
3. 重复输入同一资料、补充相关新材料、引入不同解释，观察是否更新合适条目、保留来源并避免重复和错误合并。
4. 用不同学习目标生成两棵导航树，确认它们引用同一组知识 ID，不复制正文。
5. 拆分/合并条目后，旧引用、来源、复习记录仍可查；用户纠正某项分类后，下一次整理遵守该约束。
6. 手动测试断线、重试、重启恢复；同一条手机消息不可重复触发整理或重复写知识。
7. 核心整理体验成立后，再评估微信社区适配器、主动通知和更丰富的移动界面。

本报告没有安装 DSH、部署服务、扫码绑定微信或运行上述验收。文档与源码核查证明可集成的基础；移动可用性、社区适配器兼容性和自动整理质量仍需在选定版本上验证。

## 7. 尚未解决的问题

- 当前本机实际 DSH 版本与插件兼容性未检查；本轮按用户要求仅研究公开资料。
- 具体采用原生 Web、微信还是飞书，需结合用户入口偏好；这不会改变知识核心设计。
- 是否已有常驻主机及其公网/私网条件未知；关机电脑不能提供随时在线服务。
- 社区候选没有本机验收。先验证一条完整移动链路，再决定复用、修补还是实现一个很薄的渠道插件。
