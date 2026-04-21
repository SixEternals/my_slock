# 5. Copilot 官方接入边界

## 已确认可行的官方路径

当前项目已经确认并实际验证了以下官方路径：

1. `copilot login`
2. `copilot -p ...`
3. 环境变量令牌优先级：
   - `COPILOT_GITHUB_TOKEN`
   - `GH_TOKEN`
   - `GITHUB_TOKEN`
4. BYOK provider：
   - `COPILOT_PROVIDER_BASE_URL`
   - `COPILOT_PROVIDER_API_KEY`
   - `COPILOT_PROVIDER_TYPE`

这些路径都来自当前机器上的 `copilot --help`、`copilot login --help`、`copilot help environment`，并且其中登录和非交互调用已经实测通过。

## 当前项目已经做到哪一步

目前项目已经做到：

1. 在 Web UI 里检查 `copilot` 是否已可用
2. 在 Web UI 里重新发起官方 `copilot login` 设备流
3. 在后端把本机 `copilot` CLI 作为真实 provider 调用
4. 把真实返回结果写入 `messages` 和 `run_steps`
5. 支持在发起 Run 时切换 `text / tools` 两种模式

## 当前明确不能默认做的事情

以下事情目前没有公开官方路径可直接支持，因此项目不应默认走这条路：

1. 模拟未公开的 Copilot 私有协议
2. 伪造或逆向 Web/IDE 内部调用链
3. 宣称存在通用的、对第三方本地应用公开的 Copilot Chat 私有 API

## 退出登录的边界

当前这台机器上的 `copilot` CLI 没有公开的 `logout` 子命令。

这意味着当前项目可以官方支持：

1. 状态检查
2. 重新登录
3. 重新发起设备流

但不能宣称“已官方支持退出登录”，除非未来 CLI 本身新增对应命令。

## 当前默认运行方式

由于 `copilot` 在允许工具时容易把简单请求扩展成工具执行，当前项目现在区分成两种模式：

1. `text`
2. 默认模式
3. 禁止工具调用
4. 禁止读取文件和运行命令
5. 适合先承担“结构化建议”和“协作结论”输出

## 工具模式的边界

项目现在也支持 `tools` 模式，但它是显式切换出来的，不应作为默认值：

1. 会打开 Copilot CLI 的工具权限
2. 允许读取当前工作区和运行命令
3. 更适合必须结合本地代码与环境才能回答的问题
4. 风险、耗时和不确定性都高于 `text` 模式

## 后续扩展建议

后面如果要继续扩展，建议按这个顺序：

1. 增加 `tools` 模式的权限边界与风险提示
2. 把当前整包快照式更新继续细化成步骤级流式事件
3. 增加后台任务和超时重试
4. 再评估是否需要引入更多官方 provider
