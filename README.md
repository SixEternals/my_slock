# Slock Lite

`Slock Lite` 是一个从零设计的本地多 Agent 协作平台骨架，目标不是复制私有实现，而是按公开可观察能力做一套可扩展、可自托管、可接入量化系统的替代方案。

## 当前范围

- 本地启动一个后端服务和一个 Web UI
- 支持 `team / channel / agent` 的核心模型
- 使用 SQLite 持久化 Team、Channel、Agent、消息流和运行记录
- 提供最小可用的 Channel 编排接口，生成多 Agent 协作轨迹
- 提供 Provider Profile 持久化和适配层
- 已接入本机 `copilot` CLI 作为真实 provider
- 为多模型提供统一接入层预留结构
- 为量化执行、风控、审计留出扩展点

## Clean-Room 原则

- 不获取、不使用第三方私有源代码
- 不依赖逆向提取出的受保护实现细节
- 只基于你提供的产品观察、公开行为和自定义设计推进

## 第一阶段目标

1. 跑通本地管理台骨架
2. 定义核心数据模型和 API
3. 建立后续接入模型供应商与量化执行器的扩展边界

## 目录结构

```text
apps/
  server/   Fastify API
  web/      React + Vite 管理台
packages/
  shared/   共享类型定义
docs/
  product-scope.md
  architecture.md
```

## 启动方式

```bash
npm install
npm run dev
```

默认端口：

- Web UI: `http://localhost:5173`
- API: `http://localhost:8787`

数据库默认位置：

- `data/slock-lite.sqlite`

## 当前 API

- `GET /health`
- `GET /api/overview`
- `GET /api/providers`
- `PATCH /api/providers/:providerId`
- `GET /api/github/auth`
- `POST /api/github/auth/start`
- `POST /api/github/auth/cancel`
- `GET /api/channels/:channelId`
- `GET /api/channels/:channelId/events`
- `POST /api/channels/:channelId/messages`
- `POST /api/channels/:channelId/runs`

## GitHub Browser Login

当前 Web UI 已接入一层 GitHub 官方网页登录向导：

- 你可以先选 `HTTPS` 或 `SSH`
- 页面会调用 `gh auth login --web`
- 后端会返回一次性 device code
- 前端会直接打开 GitHub 官方设备登录页：`https://github.com/login/device`

这条链路解决的是 GitHub CLI 的官方登录，不等于 GitHub 对第三方本地应用公开了通用 Copilot Chat API。

## Copilot CLI Provider

当前项目已经支持把本机 `copilot` CLI 作为真实 provider 使用：

- `provider-copilot-cli` 会调用本机 `copilot -p`
- 默认不显式传 `--model`，交给 Copilot CLI 自行选型
- Run 支持两种模式：`text` 与 `tools`
- `text` 模式默认关闭工具、文件读取和命令执行，优先保证稳定性
- `tools` 模式会显式打开 Copilot CLI 的工具权限，适合需要真实检查工作区的任务
- 真实返回内容会写入 `run_steps` 和 `messages`

## Streaming Runs

当前 Run 已经改成后台执行 + SSE 实时更新链路：

- `POST /api/channels/:channelId/runs` 会立刻返回 `202 Accepted`
- 后端把真实 provider 调用放到后台继续执行
- `GET /api/channels/:channelId/events` 会持续推送 Channel 快照
- 前端优先通过 SSE 实时刷新 `messages`、`run_steps` 和 Agent 状态
- 如果实时流断开，前端会临时回退到每 2.5 秒轮询，直到连接恢复

这意味着 Web UI 不需要一直阻塞等待 `copilot` 返回，真实耗时会体现在运行轨迹里，而且运行中的步骤变化可以直接看到。

## 下一步实现建议

- 为流式 Run 增加更细粒度的步骤级事件，而不是整包快照
- 为 `tools` 模式增加更严格的权限边界与超时策略
- 为 provider profile 增加真实密钥存储和连通性测试
- 增加量化模块：行情订阅、策略执行、权限控制、审计日志

## 安全提醒

你仓库里的 `slock使用方式` 文件暴露了一个机器 API Key。无论它是否仍有效，都应该立即在对应平台上轮换或吊销。
