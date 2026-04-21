# Architecture

## 总体设计

系统分为三个层次：

1. Web UI：团队、频道、Agent 的管理和观察界面
2. Control API：保存配置、分发任务、返回执行状态
3. Runtime Adapters：模型供应商、量化执行器、日志和审计

## 初始模块

### `apps/server`

- 提供健康检查
- 提供 Overview API
- 使用 SQLite 保存工作台状态
- 提供 Channel 详情、消息写入和运行编排 API
- 提供 Provider Profile 查询与更新 API
- 托管 GitHub CLI 官方网页登录会话

### `apps/web`

- 展示 Team / Channel / Agent 视图
- 后续增加聊天、任务面板、日志和执行控制

### `packages/shared`

- 共享领域模型
- 共享 API 返回类型

## 关键边界

### Provider Adapter

统一封装模型调用，避免上层绑定到单一供应商。

建议接口：

- `listModels()`
- `sendMessage()`
- `streamMessage()`
- `healthcheck()`

当前实现：

- `provider_profiles` 使用 SQLite 持久化
- Agent 通过 `provider_profile_id` 关联 provider
- 编排器根据 provider kind 选择对应 adapter 模板
- health 根据 `is_enabled` 和 `api_key_hint` 计算
- `copilot-cli` provider 会真实调用本机 `copilot -p`

### GitHub Auth Bridge

用于把 `gh auth login --web` 这条官方浏览器链路搬进当前 Web UI：

- 用户在页面选择 `https` 或 `ssh`
- 后端启动 `gh auth login --web`
- 前端展示 device code
- 用户在 GitHub 官方设备登录页完成授权

这层只负责 GitHub 官方登录，不模拟私有 Copilot 协议。

### Quant Adapter

统一封装交易和行情能力。

建议接口：

- `getAccounts()`
- `getPositions()`
- `subscribeMarketData()`
- `submitOrder()`
- `cancelOrder()`

### Audit Layer

所有敏感动作都应记录：

- 谁触发的
- 由哪个 Agent 执行
- 输入上下文是什么
- 输出了什么
- 是否触发交易或文件修改

## 数据演进路径

当前阶段使用 SQLite 本地文件。

后续建议：

1. 继续使用 SQLite 做单机快速起步
2. Postgres：多人协作和审计增强
3. 对象存储：保存附件、日志快照、回放文件
