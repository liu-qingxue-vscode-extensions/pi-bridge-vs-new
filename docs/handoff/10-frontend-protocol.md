# 前端协议层拆分（第一阶段）

- `webview-src/TS/chat/apply.ts` 从 643 行收为薄桥（45 行）：仅保留 ResizeObserver + window message 监听 + 依次调用领域 handler。
- 新增 `webview-src/TS/chat/protocol/`：
  - `rules.ts`：纯规则/决策（无 DOM/宿主依赖，可直接单测）
  - `state.ts`：cmdCache + findTool
  - `replay.ts`：lastSnapshot/agentBusy/replayPending/snapshotSeq、replaySnapshot、配置变化重画、snapshot/agentState 处理
  - `patch.ts` + `patches/bubbles.ts` / `patches/tools.ts` / `patches/misc.ts`：ChatPatch 按气泡/工具/状态通知分发
  - `host-config.ts` / `host-chat.ts`：宿主消息按领域分发（每个 handler 命中返回 true，顶层依次尝试）
- 旧 `apply.ts` 里靠注释/注解约定的行为转为 `scripts/test/frontend-protocol.test.ts`：
  - 无快照跳过、流式中延后、空闲向宿主请求最新快照
  - 纯实时 styleVars 不触发整页重画；结构项变化才触发；与对象顺序无关
  - cmdSummary 缓存超过上限后下一次写入清空、空命令忽略
  - 只有新用户气泡才刷新分叉按钮
  - 旧快照渐进加载收尾不能碰新快照 DOM
  - insertToInput 已有输入时换行追加
- 现有行为保持不变；后续阶段继续：大文件拆分（cmdrail/noticeboard/input/model-picker/markdown）、状态 owner 收束、协议类型收紧。
