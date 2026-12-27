# 前端协议类型收紧与状态契约（第六阶段）

- 新增 `src/view/chat/chat-post.ts`：导出 `ChatPost` 强类型发送契约（按 `ChatMessage` 联合类型约束 `kind` 与 `payload`；无 payload 的消息可省略参数）。
- `Chat.post` 改为强类型泛型；动态转发 `BackendMessage` 的唯一逃逸口为 `Chat.postRaw`（仅供 `wire-pi-events` 协议桥接）。
- 收紧各领域 `postChat`/`post` 依赖类型为 `ChatPost`：
  - `ChatHost` / `ChatQueue` / `ModelControls` / `ChatLifecycle` / `PiStateTracker` / `ChatStatus`
  - `SessionController` / `SessionReplay` / `SessionActions`
  - `CommandController` / `CommandParams` / `SkillsActions` / `InteractionHost`
- 去掉 `noticesCleared` 多余的第二参数（`true`），统一无 payload 消息调用；`pushCmdSummaries` 的发送端口收窄为 `cmdSummary`。
- `theme` 消息 contract 贴合实际 `ThemePayload`（`theme?: unknown`）；前端 `highlight.ts` 用运行时类型守卫读取主题名，不额外引入 `as`。
- `webview-src/TS/chat/state.ts` 定义显式 `UiState` 接口约束 `ui` 对象；清理 `webview-src/chat.ts` 中重复注册的 `setupInput`。
- 行为保持不变；测试 245 项（244 通过，1 项本地模型不可达跳过）。
