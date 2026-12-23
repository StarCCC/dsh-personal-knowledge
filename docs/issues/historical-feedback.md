# 历史反馈归档

| 反馈 | 分析与处理 | 版本 / 验证边界 |
| --- | --- | --- |
| Host 插件没有 Windows 可视化配置页 | 注册桌面配置入口，保存即时生效；支持数据目录复制和切换 | [0.2.0](../changelog/0.2.0.md)，Remote/Gateway 与构建后页面自动化验证 |
| 选择整理模型后回到手工填写项 | 按 provider/model 组合回显，刷新列表与重读后保持 | [0.3.0](../changelog/0.3.0.md) |
| 希望使用 DeepSeek 联网且多个来源只有故障切换 | 扩展为外部知识来源；搜索聚合、去重、保留逐来源摘要，正文仍故障切换 | [0.3.0](../changelog/0.3.0.md)，真实账号可用性由 DSH 配置决定 |
| MiniMax content.text 中的 JSON organic/link 进入 unstructured | 解析文本 JSON 后应用 resultsPath 与字段映射 | [0.3.1](../changelog/0.3.1.md)；[MiniMax 指南](../usage/minimax.md) |
| kb_configure 的 settings.version 在工具通道缺失 | 工具输入列出显式 schema，缺省版本补 1；文件及配置页保持严格校验 | [0.3.2](../changelog/0.3.2.md)；已验证缺字段兼容，未复现上游吞字段的具体环节 |
| 其他 MCP 返回格式兼容性不明确 | 共用解码，支持多文本块/JSON 代码块、正文映射、明确错误信封；增加来源测试 | [0.4.0](../changelog/0.4.0.md)；不保证识别所有服务私有格式 |
| dsh-pocket 另起 Web 进程与桌面争用数据库 | 用户改为尝试连接 Windows 桌面端，取消并发数据库方案 | 未修改排他锁，不宣称支持两个进程同时使用同一目录 |
| 正文 AI 味和纠错后反复复述旧错误 | 已有简洁表述指令，首次试用发现效果仍不稳定 | 见[本轮评估](mykb-evaluation-2026-10-30.md)，不能认为仅提示词已解决 |

每版原始首页与验证记录见[版本目录](../changelog/README.md)。原始设计与调研保留在 `docs/design`、`docs/research`，其中未实现的设想不代表已交付功能。
