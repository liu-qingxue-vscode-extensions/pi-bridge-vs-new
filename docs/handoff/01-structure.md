# 当前结构（0.0.50）


```
pub-type/backend-chat-msg/
  index.d.ts / patch.d.ts / tool-block.d.ts / snapshot.d.ts / system.d.ts
  estimate.d.ts          EstimateData{ input,output,thinking,cost } / ModelPrice
  ext-status.d.ts        ExtStatusItem{ key, text }（setStatus 状态栏）
src/
  runtime/               policy.ts + agent-runtime.ts（RuntimeFacts + 动作×相位策略 + guard）
  pi/
    client.ts            生命周期/握手/RPC/事件（自动加载 in-pi）
    session-store.ts     会话发现/两级 I/O/globalState 元数据缓存
    session-scan.ts      扫会话文件补 name/turns/broken
    session-files.ts     删除/校验/目录工具（先 trash→gio→unlink）
    model-limits.ts      contextWindow + 模型价目表（getModelPrices / findModelPrice）
  bridge/
    format-backend.ts    pi 事件 → ChatPatch（含 message_start role=system/custom、message_end、setStatus→extStatus）
    replay.ts            历史消息 → ChatPatch（保留完整 usage/cost/durationMs、估算字段）
    replay-estimate.ts   历史块级估算；只依赖 EstimateCache 窄端口（输入块按下一回答模型、输出块按本回答模型）
    estimate/
      types.ts           CachedEstimateRow + EstimateCache 端口（计算层不绑定 SQLite）
      schema.ts          表 DDL + SCHEMA_VERSION/ESTIMATE_VERSION 分离 + withTransaction + 旧库迁移
      store.ts           EstimateStore（SQLite 实现：CRUD/指纹校验/级联清理）
      open.ts            openEstimateStore（损坏库隔离备份并重建）
    token-estimate.ts    共享纯估算函数（estimateTokens/cost/system/hash；后端与 webview 共用）
    session-file.ts      读会话 jsonl（活跃路径/压缩/完整历史；附加 entryId/provider）
    system-context.ts    role=system 解析
    proposal.ts          单提案 + 决策协议（edit/create + range/text 定位）
    proposal-session.ts  从会话 JSONL 活跃路径恢复待审提案（custom / custom_message）
    tour/                讲解剧本子系统：types / storage / create / edit / refresh / play-entry / git / trace / index
  app/
    wire-pi-events.ts    pi 原始事件路由（调试/状态/提案/剧本/用量/交互/ChatPatch，保持原顺序）
    wire-commands.ts     扩展命令注册（tour/proposal/debug/input/面板切换）
    wire-watchers.ts     VS Code 配置监听 + in-pi 开关监听
  view/
    chat/ host.ts        ChatHost 门面（消息路由 + prompt/in-pi/提案/inPi 开关）
         queue.ts        ChatQueue（插话/排队状态、prompt+streamingBehavior 发送、清空回填）
         model-controls.ts ModelControls（模型/思考/价格/状态栏偏好）
         lifecycle.ts    ChatLifecycle（reloadPi / changeCwd，走 runtime 闸门）
         after-turn-abort.ts AfterTurnAbort（交互页勾选后：先清队列回填，再等本轮工具/轮次结束中断）
         state.ts        ChatState 权威状态（bubbles/notices/statusOrder+statusTexts）
         index.ts        Chat webview view（focusInput 带 ready 等待）
    session/estimate-cache.ts 估算缓存生命周期适配器（打开/恢复/启动清理/关闭/降级）
    session/replay.ts    会话历史重放/压缩重建/历史模式切换
    proposal-comments.ts 提案评论线程 / 会话级单例 / 讨论最新轮 / 说明↔Diff 与请求设置按钮
    settings/            设置在编辑器区面板（vscode-settings.ts 从 package.json 生成 VS Code 分组）
    session/             会话面板后端：actions.ts / controller.ts / host.ts / remove.ts / transfer.ts / replay.ts
    style-config.ts      设置→CSS 变量（字号、字号增减、状态栏 itemCount/itemWidth/blacklist 等）
    html-loader.ts       读 HTML 注入 CSP/资源/主字号 base style
  main.ts                装配根（创建对象 + 调 wire-*；配置/事件/命令细节在 app/）
  in-pi/index.ts         vs_propose_single（单提案，旧名 vs_propose）+ vs_pause（包装暂停）+ input 拦截决策
webview-src/
  chat.ts / session.ts / settings.ts / skills.ts / cmd-config.ts / interaction.ts / debug.ts
  TS/chat/
    apply.ts             host 消息/补丁分发（含 extStatus、usage/估算 hook、focusInput）
    input.ts             applyStyleVars（字号/状态栏配置实时刷新）
    estimate-display.ts  块估算文字（动作行右端；整行悬停才显示）
    live-estimates.ts    实时块估算（一次模型回答结束后统一算）
    snapshot-estimates.ts 快照重画时给实时消息补估算
    usage-bubble.ts      Token 总结块（真实 usage；默认收起，悬停展开）
    ext-status.ts        输入区状态栏（setStatus 槽位、ANSI、黑名单、key: text）
    ansi.ts              ANSI 解析/剥离/appendAnsiInline
    snapshot-render.ts   全量快照渲染（先尾后头；估算/用量块/状态）
    bubbles.ts           createBubble/动作行/克隆分叉（estimate 插在按钮前保持最右）
  session.ts             会话面板前端（分组树/多选模式/批量右键菜单）
  settings.ts            设置面板前端（Ctrl+S、展开状态/滚动保留、settingsSaved 回执）
  css/                   chat 分包（base/bubbles/input/topbar/notices/tool/...）
  settings.css/session.css/skills.css/cmd-config.css/interaction.css/debug.css
scripts/
  f5.mjs                 10 步 compile（含 mermaid-entry → dist/webview/mermaid.js 必须保留）
  test/run.mjs           node:test + esbuild + vscode-stub
  test/token-estimate.test.ts / estimate-store.test.ts / chat-state / format-backend / settings / replay / proposal-* / session-* 等（205）
```

---
- 工具渲染器：`webview-src/TS/chat/tool/`（core + registry + renderers/{read,write,edit,bash,default}；见 09-tool-renderers.md）
- 前端协议层：`webview-src/TS/chat/protocol/`（薄 apply 入口 + 领域 handler + 纯 rules + 单测；见 10-frontend-protocol.md）
- 通知面板：`webview-src/TS/chat/noticeboard/`（items / panel / gestures / rules + 入口 noticeboard.ts；见 11-noticeboard-split.md）
- 输入区：`webview-src/TS/chat/input/`（height / styles / gate / cwd / send / clipboard / rules + 入口 input.ts；见 12-input-split.md）
- 自由按钮容器：`webview-src/TS/chat/cmdrail/`（rules / drag / render + 入口 cmdrail.ts；见 13-cmdrail-split.md）
- Markdown：`webview-src/TS/chat/markdown/`（rules / stream / highlight / mermaid / events + 入口 markdown.ts；见 14-markdown-split.md）
- 宿主→前端强类型发送：`src/view/chat/chat-post.ts`（`ChatPost` / `Chat.postRaw` 仅协议桥接；见 15-frontend-types-state.md）
- 收尾纯规则：`model-picker/rules.ts`、`status-board/rules.ts`、`snapshot-render/rules.ts`（见 16-frontend-rules-finish.md）
