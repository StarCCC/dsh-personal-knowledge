# 开发与验证


Node 24.9+（DSH 0.3.0-rc.4 桌面捆绑 **24.22.3**）。源码目录中执行 `npm install --ignore-scripts`、`npm test`、`npm run check`。`npm test` 会先构建浏览器入口；单独构建可运行 `npm run build`。构建后执行 `npm pack --pack-destination artifacts` 生成安装包，或直接 `npm pack --pack-destination E:\dshWorkspace`。测试不调用付费模型或真实搜索服务；`tests/` 中的 Agent、tool 调用与 subagent 夹具按 0.3 接口编写。

宿主接口依据 DSH 0.3.0-rc.4 安装包中的 `@deepseek-ai/dsh-tools`、`dsh-system-prompt`、`dsh-subagent`、`dsh-api-settings-controller` 源码与 `docs/upgrade-guide`（改用根工具注册表、React 19、models Remote 等）。`src/dsh.js` 中的工具列表读取 `ctx.tools.getAll(scope)`；`src/network.js` 用 0.3 的原始工具调用批次；`src/workflow.js` 用扁平的 `SubagentActivationSpec`；`src/client/index.js` 改读 `remote.models.catalog()`。


## 文档约定

- 仓库 README 只介绍项目功能、安装和使用，不积累开发记录与修改历史。
- `docs/usage` 维护当前版本的操作说明。
- `docs/issues` 记录问题、复现证据、处理结果与未解决限制；状态随修复和验收更新。
- `docs/changelog` 按版本记录变化、兼容性与验证；旧发布文档只归档，不继续更新。
- `docs/design` 和 `docs/research` 保留设计与调研背景，历史设想不代表当前实现。
- 真实试用数据、密钥、临时文件不进入安装包和源码发布包。
