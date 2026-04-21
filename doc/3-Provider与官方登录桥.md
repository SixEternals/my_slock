# 3. Provider 与官方登录桥

## 本阶段做了什么

- 增加了 `provider_profiles` 持久化能力
- 让 Agent 通过 `provider_profile_id` 关联 provider
- 抽象了 `codex / openai / claude-code / custom` 的 provider adapter
- 在 Web UI 里增加了 provider 配置编辑面板
- 补了一层 GitHub 官方网页登录桥
- 确认了本机 `copilot login` 官方设备流可用，并已完成登录验证

## 解决了什么问题

### 问题 1：之前只有“模拟 Agent”，没有“可配置 provider”

解决方式：

1. 新增 provider profile 表和接口
2. 把 provider 配置从写死常量改成可编辑数据
3. 让 Run 输出根据 provider 类型变化

### 问题 2：你的终端环境里 Copilot 登录不顺

解决方式：

1. 先核对 GitHub 官方公开登录路径
2. 确认 `gh auth login --web` 是 GitHub CLI 官方浏览器认证方式
3. 确认 `copilot login` 是 Copilot CLI 官方设备流方式
4. 实际获取一次性 code，让你在浏览器完成 GitHub 官方设备登录
5. 用非交互命令验证 `copilot` 已可返回结果

## 当前结论

- `copilot` 现在已经登录成功并可用
- `gh` 仍然保留着旧的失效凭据，尚未重新登录
- 这不影响后续把本机 `copilot` CLI 当作一个正式 provider adapter 来调用

## 重要边界

这里已经确认可以走的，是官方公开路径：

1. `copilot login`
2. `COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN`
3. GitHub 文档允许的 Copilot Extensions / GitHub Apps 方向

这里没有做，也不会默认做的，是未公开私有协议模拟。

## 相关位置

- `/root/code1/slock/apps/server/src/lib/providers.ts`
- `/root/code1/slock/apps/server/src/lib/github-auth.ts`
- `/root/code1/slock/apps/web/src/App.tsx`
- `/root/code1/slock/packages/shared/src/index.ts`
