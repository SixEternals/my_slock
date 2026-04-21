# 8. 交接文档 - 给下一个 AI

## 1. 项目当前定位

这个仓库是一个本地多 Agent 协作平台原型，项目根目录在：

1. `/root/code1/slock`

目标不是复刻私有实现，而是用公开可观察能力做一套可扩展、可自托管的替代方案。

当前已经走通的核心能力：

1. 本地 Web UI + Fastify API
2. SQLite 持久化
3. Team / Channel / Agent / Provider 基础模型
4. Channel 消息流、Runs、Run Steps
5. Provider Profile 编辑
6. GitHub 官方网页登录链路
7. Copilot 官方设备登录链路
8. `copilot-cli` 真实 provider 调用
9. 后台 Run
10. SSE 实时快照更新
11. `text / tools` 两种 Copilot 运行模式

## 2. 用户偏好与协作要求

这个用户更偏执行导向，不喜欢空谈。

你和用户协作时要注意：

1. 少讲概念，多直接推进
2. 文档统一写在根目录 `doc/`
3. 用户接受官方 Copilot 登录流程，不接受伪造私有接口
4. 如果涉及 Copilot 登录，应坚持官方路径：
   `copilot login`
   GitHub 设备流
   `copilot -p`
5. 已有脏数据和历史失败 Run 不一定要清
6. 不要伪造 Copilot `logout`

## 3. 当前仓库结构

主要目录：

1. `apps/server`
2. `apps/web`
3. `packages/shared`
4. `docs`
5. `doc`
6. `data`

主要入口文件：

1. [index.ts](/root/code1/slock/apps/server/src/index.ts)
2. [database.ts](/root/code1/slock/apps/server/src/lib/database.ts)
3. [providers.ts](/root/code1/slock/apps/server/src/lib/providers.ts)
4. [channel-stream.ts](/root/code1/slock/apps/server/src/lib/channel-stream.ts)
5. [github-auth.ts](/root/code1/slock/apps/server/src/lib/github-auth.ts)
6. [copilot-auth.ts](/root/code1/slock/apps/server/src/lib/copilot-auth.ts)
7. [App.tsx](/root/code1/slock/apps/web/src/App.tsx)
8. [styles.css](/root/code1/slock/apps/web/src/styles.css)
9. [index.ts](/root/code1/slock/packages/shared/src/index.ts)

## 4. 当前真实运行状态

当前代码层面已经完成：

1. `agent-builder` 默认绑定 `provider-copilot-cli`
2. `provider-copilot-cli.model` 默认是 `default`
3. 发起 Run 时会写入 `runs.execution_mode`
4. 后端执行时会根据 `executionMode` 切 `text / tools`
5. 前端会通过 SSE 接收 Channel 快照
6. SSE 断线时前端会回退到轮询

需要特别注意：

1. 用户当前常用端口还是 `8787`
2. 如果 `8787` 上跑的是旧 server，新的 SSE 与模式切换不会表现出来
3. 我验证新逻辑时曾在 `8788` 临时起过新 server，验证完成后已停掉

## 5. 已验证通过的事项

已经明确验证过：

1. `npm run typecheck`
2. `npm run build`
3. `GET /api/copilot/auth`
4. `POST /api/copilot/auth/check`
5. `POST /api/channels/:channelId/runs` 返回 `202 Accepted`
6. SSE `GET /api/channels/:channelId/events` 能收到：
   初始快照
   运行中快照
   `heartbeat`
7. `executionMode: "text"` 能落库并回传
8. `executionMode: "tools"` 能落库并回传

实测样例：

1. `channel-core` 上用 `text` 模式发过一次验证 Run
2. `channel-quant` 上用 `tools` 模式发过一次验证 Run

## 6. 当前已知边界

当前不要误判这些点：

1. `copilot-cli` 是当前唯一真实 provider
2. `openai / codex / claude-code / custom` 目前主要还是模拟 adapter
3. `tools` 模式权限比较粗，只是先把 CLI 能力打开
4. SSE 现在推的是整包快照，不是步骤级增量事件
5. `gh auth status` 可能失效，但这不等于 `copilot login` 失效
6. 当前机器上的 `copilot` CLI 没有公开 `logout` 子命令
7. SQLite 基于 Node 24 `node:sqlite`，会有 experimental warning

## 7. 关键数据与数据库

数据库文件：

1. `data/slock-lite.sqlite`

当前关键表：

1. `teams`
2. `channels`
3. `provider_profiles`
4. `agents`
5. `channel_agents`
6. `messages`
7. `runs`
8. `run_steps`

当前关键字段：

1. `agents.provider_profile_id`
2. `runs.execution_mode`
3. `provider_profiles.model`
4. `provider_profiles.supports_tools`

Schema 迁移方式：

1. 启动时用 `ensureColumn(...)` 自动补列
2. 目前没有独立 migration 系统

## 8. 当前文档情况

`doc/` 下已经有：

1. [1-从观察到立项.md](/root/code1/slock/doc/1-%E4%BB%8E%E8%A7%82%E5%AF%9F%E5%88%B0%E7%AB%8B%E9%A1%B9.md)
2. [2-数据层与工作台.md](/root/code1/slock/doc/2-%E6%95%B0%E6%8D%AE%E5%B1%82%E4%B8%8E%E5%B7%A5%E4%BD%9C%E5%8F%B0.md)
3. [3-Provider与官方登录桥.md](/root/code1/slock/doc/3-Provider%E4%B8%8E%E5%AE%98%E6%96%B9%E7%99%BB%E5%BD%95%E6%A1%A5.md)
4. [4-当前状态与下一步路线.md](/root/code1/slock/doc/4-%E5%BD%93%E5%89%8D%E7%8A%B6%E6%80%81%E4%B8%8E%E4%B8%8B%E4%B8%80%E6%AD%A5%E8%B7%AF%E7%BA%BF.md)
5. [5-Copilot官方接入边界.md](/root/code1/slock/doc/5-Copilot%E5%AE%98%E6%96%B9%E6%8E%A5%E5%85%A5%E8%BE%B9%E7%95%8C.md)
6. [6-当前版本操作指南.md](/root/code1/slock/doc/6-%E5%BD%93%E5%89%8D%E7%89%88%E6%9C%AC%E6%93%8D%E4%BD%9C%E6%8C%87%E5%8D%97.md)
7. [7-开发者接入与调试指南.md](/root/code1/slock/doc/7-%E5%BC%80%E5%8F%91%E8%80%85%E6%8E%A5%E5%85%A5%E4%B8%8E%E8%B0%83%E8%AF%95%E6%8C%87%E5%8D%97.md)

这些文档已经能帮助你快速建立上下文，不需要从头猜。

## 9. 推荐接手顺序

如果你是下一个 AI，建议按这个顺序接手：

1. 先读 [4-当前状态与下一步路线.md](/root/code1/slock/doc/4-%E5%BD%93%E5%89%8D%E7%8A%B6%E6%80%81%E4%B8%8E%E4%B8%8B%E4%B8%80%E6%AD%A5%E8%B7%AF%E7%BA%BF.md)
2. 再读 [6-当前版本操作指南.md](/root/code1/slock/doc/6-%E5%BD%93%E5%89%8D%E7%89%88%E6%9C%AC%E6%93%8D%E4%BD%9C%E6%8C%87%E5%8D%97.md)
3. 再读 [7-开发者接入与调试指南.md](/root/code1/slock/doc/7-%E5%BC%80%E5%8F%91%E8%80%85%E6%8E%A5%E5%85%A5%E4%B8%8E%E8%B0%83%E8%AF%95%E6%8C%87%E5%8D%97.md)
4. 然后查看：
   [App.tsx](/root/code1/slock/apps/web/src/App.tsx)
   [database.ts](/root/code1/slock/apps/server/src/lib/database.ts)
   [providers.ts](/root/code1/slock/apps/server/src/lib/providers.ts)
   [index.ts](/root/code1/slock/apps/server/src/index.ts)
5. 之后再根据用户当前要求继续推进

## 10. 推荐下一步工作

当前最合理的后续方向：

1. 给 `doc/` 补一个总索引页
2. 把 SSE 从整包快照升级成步骤级事件
3. 给 `tools` 模式增加更明确的权限边界和风险提示
4. 收敛 Run enqueue 返回体，避免长期返回太重
5. 再考虑接更多真实 provider

## 11. 交接提醒

你接手时先确认两件事：

1. 当前 `8787` 上跑的是不是最新 server
2. 用户现在想继续做产品收尾、文档整理，还是继续深挖功能

如果表现和代码不一致，先怀疑运行进程不是最新，而不是先怀疑代码逻辑。
