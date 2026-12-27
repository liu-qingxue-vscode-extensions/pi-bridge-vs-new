# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当“要做哪些事”的参考，不照抄结构）
> 功能清单: `docs/PORTING.md`；架构: `docs/ARCHITECTURE.md`
> 当前提交: `f5b42f7 0.0.41`（评论线程按钮移到标题栏 + 剧本讲解取消 20em 限高）
> 待提交: `0.0.43`（提案视图/请求设置单按钮切换 + oldText 定位 + 会话 JSONL 持久化恢复）
> 前序提交: `85ce58e 0.0.40`（编辑器右键注入）、`238f333 0.0.39`（输入框滚动边界修复 + 交互页提交后延迟中断）、`178dfa6 0.0.38`（结构清理）、`f000dc3 0.0.37`（估算缓存数据库分层重构）、`168555d 0.0.36`
> 工作区有未提交改动（0.0.43；205 项测试：本地模型不可达时 1 项跳过；**每次改动完成后都要 `npm run pack`**（0.0.41 起）；pack 后需完全退出 codium 重开）
> 另一独立审核扩展: `/home/liuqingxue/Projects/pi-audit`（软链 `~/.pi/agent/extensions/pi-audit`）；旧 `my_pi_plugin` 已移到 `~/.pi/agent/extensions/.disabled/my_pi_plugin`
> 用户编辑器是 **codium**；装完必须**完全退出重开**，不能只 reload
> 外部插件: `/home/liuqingxue/Projects/pi-tool-detail`（包 `pi-tool-detail` 2.0.0，工具名 `tool_detail_get`；提交 `6fafeaa`，已软链到 `~/.pi/agent/extensions/pi-tool-detail`）

---

## 1. 硬性约定（用户反复强调）

1. **冷启动只能由用户动作触发**；打开面板、webview ready、看快照、replay、调试板绝不能拉起 pi。
2. **pi 事件唯一出口** `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 必须是 `pi.onEvent` 第一行；原始事件流只进不改。
3. **类型契约**以 `pub-type` 为唯一真相；内部字段尽量必填（空用 `null`）；外部输入用 `?`/`unknown` + 运行时校验；禁止 `as`（少数测试/旧代码例外）；`pub-type` 转发用 `export type * from`。
4. 破坏性动作走 `AgentRuntime.guard()`；只读动作不走闸门；事实只有一个写入者。
5. 单文件尽量 < 400 行；注释简洁中文；长篇决策写文档；**不提交 Git**（只给提交词）。
6. 改 `package.json` contributes.configuration 后必须 `npm run gen:settings`。
7. 每块改完跑 `npm run compile` + `npm test`，然后**必须 `npm run pack`**（用户 0.0.41 起要求以后每次都要打包）；pack 后需完全退出 codium 重开。
8. **不要用 grep 直接扫 codium 21MB 单行 workbench.desktop.main.js 打印大段匹配**（卡前端）；用 Python 切片小窗口读。
9. 用户语音转文字常把「会话」转成「绘画」——一律按**会话**理解、文案也写会话。
10. 用户讨厌：`as`、重复类型、`?` 滥用、静默失败、写死魔数、长注释、重复造轮子（先查 pi 原生能力）、不验证就假设可行。
11. 用户经常说“有疑惑立刻问”；方案要先讲框架/第一性原理；用户说“先别动/先回答”不要改代码。

---

## 2. 当前结构（0.0.26）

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
    proposal.ts          单提案 + 决策协议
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
    proposal-comments.ts 提案评论线程（VS Code Comments API）
    settings/            设置在编辑器区面板（vscode-settings.ts 从 package.json 生成 VS Code 分组）
    session/             会话面板后端：actions.ts / controller.ts / host.ts / remove.ts / transfer.ts / replay.ts
    style-config.ts      设置→CSS 变量（字号、字号增减、状态栏 itemCount/itemWidth/blacklist 等）
    html-loader.ts       读 HTML 注入 CSP/资源/主字号 base style
  main.ts                装配根（创建对象 + 调 wire-*；配置/事件/命令细节在 app/）
  in-pi/index.ts         vs_propose（普通工具）+ vs_pause（包装暂停）+ input 拦截决策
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
  test/token-estimate.test.ts / estimate-store.test.ts / chat-state / format-backend / settings / replay / session-* 等（199）
```

---

## 3. 最近几轮的核心实现

### 3.1 字号统一调度（0.0.25）

- **新配置分类「字号」**（`pi-bridge.font.*`，全是相对增减 px）：
  - `pi-bridge.font.main`：主字号 = VS Code 字号 `--vscode-font-size` + 增减值（默认 0）
  - `pi-bridge.font.input`：相对主字号增减（默认 +1）
  - `pi-bridge.font.notice`（默认 -1）
  - `pi-bridge.font.settings`（默认 -1；作用于 `.sg-title/.s-label/.s-desc`）
  - `pi-bridge.font.tool`（默认 0）
  - 所有旧 `pi-bridge.style.*FontSize` 已移除。
- `src/view/style-config.ts` 计算 `--pi-font-base` / `--pi-input-font-size` / `--pi-notice-font-size` / `--pi-settings-font` / `--pi-tool-font-size`（`calc(base ± Npx)`）。
- `src/view/html-loader.ts` 给**所有 webview** 注入 `<style>:root{--pi-font-base: calc(var(--vscode-font-size, 13px) ± Npx)}</style>`（没走 styleVars 的页面也有主字号）。
- 所有页面 CSS body 统一 `font-size: 1rem`（html font-size = `--pi-font-base`）；所有硬编码 px 字号按 13px 基准转换为 rem（`11px→0.846rem` 等）；katex 不动。
- `windows.zoom`（Ctrl+加号）只是整体再缩放，不改 CSS 字号数值。
- `sessions.ts` 会话标题自适应字号改为读取当前 computed font-size（不再写死 13/9px）。
- 配置监听：`onStyleChange` 监听 `pi-bridge.style/font/status`；主进程同步刷新设置面板样式。

### 3.2 块级估算 + SQLite 缓存（0.0.24）

- **估算口径**：汉字≈1 token/字；英文数字符号 4 字符≈1 token；向上取整；UI 标 `≈`；要算费用时用 `pi-bridge` 模型价目表（每百万 token；`modelPrices` 消息由宿主推送；拿不到价格不显示费用）。
- **块类型与字段**：
  - 用户/紫色自定义/蓝色系统：`输入 ≈ N tokens · 费用 ≈ ¥X`
  - 思考：`思考 ≈ N tokens · 费用 ≈ ¥X`
  - 正文：`输出 ≈ N tokens · 费用 ≈ ¥X`
  - 工具：`结果输入 ≈ N tokens · 调用输出 ≈ M tokens · 费用 ≈ ¥X`
  - 压缩块不显示估算。
- **位置**：`.bubble-actions` 最右端；整个动作行 hover 才显示（按钮+估算同步出现）；`.bubble-estimate` 11px/同字色/`margin-left:auto`。
- **时机**：实时流不在流式中算，等一次模型回答结束（`endBubble`）统一算；输入块（用户/自定义/系统/工具结果）用下一次模型回答的模型算输入费用；输出块用本次回答模型输出价；工具结果先显示输入 token，下一次回答后补费用。
- **历史**：`computeReplayEstimates(messages,{sessionPath,store,prices})` 按消息/块生成估算；`messagesToPatches(messages, estimates)` 把 `estimate` 挂到 patch/块；快照块带 `estimate`；`snapshot-render` 显示；`snapshot-estimates.ts` 在快照重画时给实时消息补估算。
- **SQLite 缓存** (`src/bridge/estimate/*`, `node:sqlite`, globalStorage/token-estimates.sqlite)：
  - 表 `meta`（`schema_version` + `estimate_version`）/ `sessions(path, updated_at)` / `block_estimates(session_path, entry_id, block_key, content_hash, input_tokens, output_tokens, thinking_tokens)`。
  - 只缓存 token 数，不缓存费用（价格变化不影响）。
  - 版本分离：`SCHEMA_VERSION` 变化重建表；`ESTIMATE_VERSION` 变化只清派生行；旧库 `meta.version` 首次打开自动迁移（口径一致保留缓存），当前两者都是 1。
  - 连接配置 WAL + `foreign_keys=ON` + `busy_timeout=5000`；写入走 `withTransaction`；`sessions.updated_at` 每次 put 刷新。
  - 缓存损坏（SQLITE_CORRUPT / NOTADB）时 `openEstimateStore` 把旧库改名为 `.corrupt-<时间戳>` 并重建；其他错误照常降级为无缓存。
  - 压缩视图/完整历史共用块缓存：只补缺失块；`pruneMissing()` 先筛掉存在文件再事务删缺失会话（级联删块）；启动时也清一次。
  - 缓存读写失败不影响渲染。

### 3.3 Token 总结（真实 usage，0.0.24→0.0.29）

- 每次模型回答末尾追加 `.bubble-wrap.usage`（`createUsageBubble`）：
  - 设置分类顶层「Token 总结」（`pi-bridge:Token 总结`，不再属于气泡）；样式对齐思考块低存在感（透明底、0.95em、descriptionForeground）；
  - 默认收起；展开方式 `pi-bridge.style.tokenSummaryHoverExpand`（默认 true 悬停展开；false 点击切换，切换模式自动重置 payload）；
  - 头部居中（两侧细横线）；标题：`Token 总结（本轮 X tokens · 费用 ¥X · 上下文占比 P%）`；
  - 明细两列网格（按列填充，10 项左右各 5 项）：模型 / 未缓存输入 / 缓存读 / 缓存写 / 输出 / 其中思考 / 其中图片输出 / 本轮 / 上下文占比 / 费用 / 耗时 / 输出速度；
  - **本轮 = input + cacheWrite + output**（排除重复 cacheRead）；合计等用 k/M 缩写；
  - **上下文占比 = 本轮 / modelLimits[model] contextWindow**；modelLimits 晚到自动重算；`pi-bridge.style.tokenSummaryShareWarnPct`（默认 1）超过阈值时标题占比值与明细「上下文占比」行标红；
  - 费用：真实 usage.cost，标注「模型真实账单 / 价目表估算」。
- 历史 replay `readUsage` 补齐 `cacheWrite1h/imageOutput/完整 cost/totalFromProvider`；`durationMs` 进快照。
- 开关：`pi-bridge.style.showTokenSummary`（默认 true）、`tokenSummaryHoverExpand`、`tokenSummaryShareWarnPct`。

### 3.4 输入区状态栏（0.0.26）

- 位置：`#input-bar` 内，发送按钮左侧二级容器 `#ext-status-bar`（`#ext-status-slots` + 末尾固定 `#ext-status-more`「更多」按钮，目前无动作）。
- 数据：`extension_ui_request method=setStatus` → format-backend 产出 `ChatPatch {kind:"extStatus", key, text}`；`text=null`（缺失/空串）为清空。ChatState 保存 `statusOrder`（首次有内容才注册）+ `statusTexts`，快照带 `statuses`；pi 重载/cwd 时 `clearStatuses()`。
- 前端 `ext-status.ts`：
  - 只渲染有内容且不在黑名单的状态项（空文本不注册不占位，避免空腔）；
  - 按注册顺序显示前 `itemCount - 1` 项 + 末尾「更多」；
  - 每项内容 `statusKey: statusText`；ANSI 颜色用 `parseAnsi` 解析成带色片段，title 为去掉控制码的纯文本；
  - 固定宽度槽位，超长省略；hover title 看全文。
- 设置分类「状态栏」：
  - `pi-bridge.status.itemCount`：总项数（含更多），默认 4，范围 1–10；
  - `pi-bridge.status.itemWidth`：单项目固定宽度，默认 112px，范围 40–400；
  - `pi-bridge.status.blacklist`：字符串数组，按 statusKey 精确匹配，不显示也不占槽位。
  - 三项经 styleVars 实时下发（`--pi-status-items` / `--pi-status-item-w` / `--pi-status-blacklist` JSON 字符串）。

### 3.5 顶部状态板（通知 + 状态标签，0.0.26→0.0.29）

- `#top-area` 顺序：状态行 → 按钮行 → 通知工具栏（现在左侧是标签栏）→ 面板内容；展开时状态行/按钮行不动。
- 通知工具栏左侧改成标签：`通知` / `状态`；右侧 `清空` 只在通知页显示。
- 状态页：`#status-board-list` 完整显示所有已注册扩展状态（按注册顺序，含黑名单/被条数截断/已清空项），保留 ANSI 颜色；每项右端 checkbox 控制是否进入输入区（勾选=非黑名单，取消=加入 `pi-bridge.status.blacklist`，状态板仍显示）；写 `pi-bridge.status.blacklist` 直接走 workspace 配置，不经过设置面板保存。
- 「更多」按钮：打开面板并切到状态页；已在状态页时再次点击收起。
- 移除“点面板内部空白收起”；点外部/点状态行/底部热区仍收起。标签栏和清空按钮点击不算外部。
- 样式变量变化：`styleVars` 不再对 `pi-bridge.status.*` / tokenSummaryHover 这类纯实时项触发整页重画；需要重画的结构类配置改为向前端请求宿主最新 `ChatState.snapshot()`（`requestSnapshot`），不再用前端过期 `lastSnapshot`（旧 bug 会把界面打回空/旧会话并清状态）。

### 3.6 设置面板（0.0.26 + 0.0.25/24）

- 嵌套分组缩进：`addGroup` 按层级给标题和字段行都设 `paddingLeft = 12 + depth*14`（0 层不变；不要只给 body padding，否则子标题会没缩进）。
- `renderSettings` 保留 `collapsedState`（路径 key）和 `settingsBody.scrollTop`，保存/重读重画后展开状态和滚动位置不丢。
- **Ctrl+S / Cmd+S** 保存；保存按钮 title `保存 (Ctrl+S)`。
- 保存分流判断（`src/view/settings/actions.ts`）：
  - 保存后**不再整页 postSettings() 重读重画**；不管 pi 还是 VS Code 设置，写完后只回 `settingsSaved { keys }`，前端只清 dirty；`defaultModel` 找不到目录项时不写入且不计入 savedKeys；
  - `addKey` / `removeKey` 仍重推设置（凭据列表变了）；手动重新读取/重开面板才重新拉取；
  - RPC 模式 pi **不热加载** settings.json / models.json / prompts / extensions（已实测 + 无文件 watcher），需要重启 pi 的项保存提示仍保留。
- `createSettingsPoster` 过滤 pi 分组里 `scope === "vscode"` 或 `pi-bridge.*` 的字段，保证 VS Code 设置只在「VS Code」分组出现（目前 schema 没有重复项）。
- `settingsSaved` 已加入 `pub-type/backend-msg.ts`。

### 3.7 会话面板多选 + 批量操作 + 删除当前会话（0.0.26）

- 前端（`webview-src/session.ts`）：
  - 工具栏按钮「多选」（进入后变「退出多选」）和「全选 / 全不选」（仅多选模式显示，一个按钮按当前是否全选切换文案）；只做选择，暂不加入口批量按钮之外的新动作；
  - 多选模式每行是 `div.session-item` + 左侧 `input.si-check`（broken 行复选框禁用、不可选）；点行/复选框切换选中，不切会话；非多选模式点行仍切会话；
  - 选中集合 `selectedPaths`，列表刷新时清理失效路径；选中行高亮；
  - 右键：有选中项时菜单变批量：
    - `导出选中会话 (N)...` → `exportSessions`（JSONL，选目标目录，重名自动加后缀）
    - `导入会话...`（仍是目录级单个导入）
    - `复制选中路径 (N)`（换行拼接 + toast）
    - `删除选中会话 (N)` → `deleteSessions`
  - 无选中项仍是原来的单条四项（导出/导入/复制路径/删除）。
- 后端：
  - `SessionActions` 新增 `removeMany(paths)` / `exportMany(paths)`；host 新增 `deleteSessions` / `exportSessions` 路由；frontend-msg 新增对应 kinds。
  - `remove.ts` 返回 `{removeOne, removeMany}`；`transfer.ts` 新增 `exportMany`。
  - **删除当前会话**：不再阻止。
    - 判定当前会话：`sessionStore.getRenderedFile() ?? (pi 已启动时 get_state.sessionFile)`；
    - 单条：先确认 `你打算删除当前正在使用的会话吗？`（继续）→ 再确认 `是否删除当前会话，并且进入空会话？`（删除）；
    - 批量包含当前会话：先确认 `你打算删除包含当前正在使用的会话的选中项吗？` → 再确认批量删除（含进入空会话说明）；
    - 确认后按用户指定顺序：**先进入空会话**（`enterEmptySession()`，复用 `enterEmptyCore`：pi 已启动发 `new_session`；未启动只清预览/状态；不把空会话落盘）→ **再删旧文件**；进入空会话失败则中止删除；
    - 提示文案统一用「会话」，不要写「绘画」。
  - 空会话 = 加号新建同款「伪新建」：未发第一条消息前磁盘不创建 `.jsonl`。

### 3.8 全局聚焦输入框快捷键（0.0.26）

- 命令 `pi-bridge.focusInput`（标题 `pi-bridge: 聚焦输入框`）。
- `contributes.keybindings` 默认 `ctrl+alt+i`（mac `cmd+alt+i`）；可在 VS Code 键盘快捷方式改。
- `Chat.focusInput()`：视图不存在时先执行 `pi-bridge.chatView.focus`，用 `pendingFocus` 等 webview `ready` 后补发 `focusInput`；webview 收到后 `inputEl.focus()`。


### 3.9 插话队列 / 交互 / 设置补充（0.0.29）

- **插话配置**：`pi-bridge.input.insertMode`（输入区分类）默认 `steer`，可选 `follow_up`；steer=当前回复/工具轮次结束后立刻插（快），follow_up=整个任务结束后再插（慢）。右键排队项只临时切换该项方式，不改配置。
- **pi 设置面板「行为」**：恢复 `steeringMode` 并新增 `followUpMode`，两项标签明确区分 steer 队列 / follow_up 队列投递模式（all / one-at-a-time）。
- **队列状态**：宿主维护 `queueItems: QueueItemView[]`（id/text/mode/source: user|external），`queue_update` 对账（并发发送用 `queueMutationDepth` 计数抑制内部中间态）；用户插话每次立刻发 pi，单条独立；命令逐条发 pi 但前端合并成一个「命令」项目内部竖线分格；用户插话项目之间独立虚线框。
- **队列交互**：无左键撤回；右键命令格=方式切换+清空队列，右键项目空白=清空队列；清空队列 `clear_queue` 后把所有未完成的**用户插话**按换行拼回输入区，命令丢弃；中断也清队列并把用户插话放回输入区，同时取消未答交互；每条被 pi 消费时由 `queue_update` 从宿主记录与前端删除。
- **交互**：不再做交互页插话缓冲/禁止命令；用户输入/命令在交互等待期间也照常立刻发给 pi 排队；交互面板与队列条互不干扰；`InteractionPanel.pendingIds()`/`InteractionHost.interrupt()` 供 abort 取消待答。
- **模型价格悬停**（0.0.28）：模型按钮自定义 HTML 小表格，顺序 输入/输出/缓存输入/缓存输出，数值右对齐，分隔线后当前模型；悬停惰性 `get_state` 取 pi 当前 cost，否则回退 models.json/models-store.json；`ModelPrice` 含 cacheRead/cacheWrite。
- **顶部状态行**（0.0.28）：cost/out/cache 命中率显示本会话累计（pi 活着 `get_session_stats`；否则读会话文件活跃路径累计，含 assistant/toolResult/compaction/branch_summary/usage 条目）；电池仍用最近一次回答上下文；空会话归零。
- **in-pi 注入总开关（锁）**：
  - 原子边界 `src/pi/in-pi-gate.ts`：配置 `pi-bridge.launch.injectInPi`（`启动` 分类，默认 false），`resolveInPiGate/currentInPiGate/isInPiInjectionEnabled`；PiClient 启动只有开关开启且产物存在才传 `-e dist/in-pi/index.mjs`；
  - 顶部按钮行 `⟳` 左侧锁按钮 `#btn-inpi-lock`：关闭时常驻显示，启用后隐藏；
  - 自绘弹窗（`webview-src/TS/chat/inpi-lock.ts` + `css/inpi-lock.css`）：文案统一在 `INPI_LOCK_COPY`（目前警告为测试占位），取消/×/遮罩/Esc 只关弹窗；启用写配置为 true（不自动重启 pi，需点 ⟳ 生效）；
  - 未来阻断统一入口：前端 `requireInPi()` / 宿主 `ChatHost.requireInPi()`；关闭时触发会推 `inPiGatePrompt` 弹同一个锁弹窗；
  - 已接入当前提案命令（accept/reject/reply）、`sendProposalDecision`、收到 `vs-proposal` 条目时的总闸门；配置变化实时推 `inPiGate`。
- **工具参数渲染**（0.0.27）：toolArgs 不显示裸 JSON 只缓存并显示占位（正在写入…等）；toolEnd 成功结构化渲染，失败/缺参数回退原始内容；工具 markdown 按源行折叠。

### 3.10 0.0.30～0.0.33 新特性与修复（压缩后重点看）

- **in-pi 注入原子边界与锁**（0.0.30）：
  - `src/pi/in-pi-gate.ts` 唯一决策：配置 `pi-bridge.launch.injectInPi`（启动分类，默认 false）；`PiClient` 只有开关 true 且产物存在才传 `-e dist/in-pi/index.mjs`。
  - 顶部 `⟳` 左侧锁按钮 `#btn-inpi-lock`（关闭时显示）；自绘弹窗 `webview-src/TS/chat/inpi-lock.ts` + `css/inpi-lock.css`，文案唯一变量 `INPI_LOCK_COPY`（警告目前是测试占位）。
  - 启用动作写配置 true（`vsSettings.refresh()` 同步），不自动重启 pi；关闭时点功能走统一阻塞：前端 `requireInPi()` / 宿主 `ChatHost.requireInPi()` 弹同一个锁弹窗。
  - 当前 in-pi 扩展仍只有提案三件套：`vs_propose` / `vs_pause` / 决定输入拦截；默认锁关闭，需要用户点启用并重启 pi。
- **状态板优先级/拖拽**（0.0.30）：
  - 配置 `pi-bridge.status.priority`（string[]，默认 []）决定输入区状态栏从左到右优先级；排序在 `ext-status.ts`，先按 priority 再按注册顺序，超 itemCount 忽略。
  - 状态板三块（`webview-src/TS/chat/status-board.ts`）：已锁定（蓝）/未配置（绿）/黑名单未启用（灰，永远最后）；锁按钮锁定/解锁；已锁定内部拖动重排、未配置拖进已锁定自动上锁插入；空锁定块拖拽时显示落点。
  - 黑名单与优先级由配置常驻：pi 重载后未上报的 key 仍显示（标注“未上报”）；中间未配置块才是动态上报内容。
- **通知/状态下拉板**（0.0.30）：
  - 标签行（通知/状态）+ 按钮行（通知清空；状态锁定按钮）；状态锁住后外部点击/状态行点击/向下拖/互斥自动收起都不收起，只有底部 ⌃ 主动收起并解除锁定。
  - 底部新增拖动把手 `#notice-resize`；通知与状态各自独立记住高度（px），宿主 `context.globalState` key `pi-bridge.chat.noticePanelHeights` 持久化；`#sb-right` 比例布局见下。
- **通知文字颜色**（0.0.30）：info/success 绿、warn 黄、error 红（图标+正文）。
- **调试噪声收敛**（0.0.30）：
  - 删除 B32 `diagLayoutSoon`/`diag.ts`（不再每次加载打印大段布局自检）。
  - Markdown/工具折叠调试日志用代码布尔常量 `TRACE_MARKDOWN=false` / `TRACE_TOOL_FOLD=false` 控制，不再加配置。
- **统一收起/悬停逻辑**（0.0.31 + 0.0.33 修复）：
  - 新配置分类 `pi-bridge:收缩与悬停`：`thinkCollapsed`、`toolCollapsed`、`toolFold` 从原分类迁入；新增 `hoverExpand`（有限枚举 thinking/tool/compaction/tokenSummary，默认 `["tokenSummary"]`；设置面板用 items.enum 下拉添加）；旧 `tokenSummaryHoverExpand` 已移除。
  - 新模块 `webview-src/TS/chat/hover-expand.ts`：4 类块共用；**打开延迟 320ms，移开立即收起**；只写 wrapper 的 `data-hover-open`（临时展开，不改 data-open）；工具块通过 `pi-hover-expand` 事件 refold；思考/压缩/Token 总结用 CSS 读取 attr。
  - **点击收起修复**：所有块统一走 `toggleBlockOpen(bubble)`；视觉已展开（含 hoverOpen）时点击 → data-open=false + 清 hoverOpen + `suppressUntilLeave`（鼠标仍在块内不会再被悬停顶开），离开后复位；移开/重新进入才重新按延迟悬停展开；Token 总结 hover 模式点击也会切换了。
- **顶栏 pi 状态项 + 事实归约系统**（0.0.32）：
  - 类型 `pub-type/backend-chat-msg/pi-status.d.ts`：`PiStateFacts { process, activity }`、`PiStateBadge`。
  - 纯逻辑 `src/bridge/pi-state.ts`：`reducePiState(facts, PiAllEvent)` / `derivePiStateBadges(facts)`；宿主跟踪器 `src/view/chat/pi-state.ts`（变化才 post `piState`，onReady repost）。
  - PiClient 新增本地生命周期事件：`pi_starting` / `pi_ready` / `pi_start_failed`（pub-type/pi-event.d.ts、src/types/pi-local.ts）。
  - 状态：未启动/启动中/就绪/已退出/启动失败；运行期：工作中/思考中/输出中/生成参数/工具名/压缩中/重试 n/m/摘要重试/插话 N/排队 N。工具条目带工具名；bash 复用 `extractCommands`（bash-parser AST）异步补主体命令，最多显示 3 个/32 字符（+N 或 …），title 保留完整。
  - 顶栏位置：`#sb-right` 内从左到右 `pi 状态 · ¥ · out · cache · 电池`；`#sb-right` flex:1 占满通知徽标右侧，内部按 flex-grow 比例瓜分：状态 64 / 花费 9 / out 9 / cache 10，电池固定 40px（不参与挤压）；所有项 min-width:0+ellipsis。电池在无会话/无分母时保留占位显示 `?`（不再隐藏）。
- **交互中断修复**（0.0.32）：`ChatHost.abort()` 改为**先 `interaction.interrupt()`** 回复所有待答交互 `cancelled`，再清队列并发 abort；修复交互阻塞 pi 时点发送转圈无效（原先 interrupt 在 finally，abort 会卡住）。
- **正文 MD 代码块字号**（0.0.33）：新配置 `pi-bridge.font.code`（字号分类，默认 -1，相对主字号增减 px）；`style-config` 生成 `--pi-md-code-font-size`；只作用于 `.bubble.text .code-block`，并与自动缩放 `--code-scale` 相乘。
- **CWD 兜底**（0.0.33）：`main.ts` 无工作区文件夹时 `cwd = os.homedir()`（显示为 ~），不再空字符串。
- **估算缓存**：原文档曾误写 `ESTIMATE_VERSION` 升到 2，实际代码/库一直是 1；现拆成 `schema_version=1` 与 `estimate_version=1`，旧库首次打开自动迁移并保留现有缓存。DB 路径 `~/.config/VSCodium/User/globalStorage/liu-qingxue.pi-bridge-vs/token-estimates.sqlite`。
- **Token 总结占比标红**：配置 `pi-bridge.style.tokenSummaryShareWarnPct`（Token 总结分类，默认 1，0–100）；超过阈值标题占比值与明细行标红；已有设置面板断言测试。
- **用户扩展 my_pi_plugin（模式/路径权限）数据位置**：
  - 全局默认配置：`~/.pi/agent/session-status/modes.json`、`~/.pi/agent/session-status/dir.json`（插件在 `~/.pi/agent/extensions/my_pi_plugin/`）。
  - 每会话实际状态不是独立文件，而是写在该会话 `.jsonl` 的 custom 条目里：`customType: "mode-guard-state"` / `"dir-guard-state"`（另有 `mode-guard-notice`/`dir-notice` 通知）。
  - 另：`~/.pi/agent/state/system-prompt-switch/sessions.json` 是另一插件按会话 UUID 记的 prompt 切换状态；`~/.pi/guard-audit.jsonl` 是审核日志；插件 `web/web-debug.log` 曾有 2.4G，已删。
- **后续方向（用户已提出，尚未实现）**：
  - 阅读保护：给原生工具加保护参数/阈值（bash/read/write 等）。pi 官方支持同名 `pi.registerTool({...})` 覆盖内置工具；可用 `createReadToolDefinition` / `createBashToolDefinition` 等工厂继承 schema/execute，`Type.Intersect` 追加参数，省略 render 槽自动继承内置渲染；promptSnippet/guidelines 不自动继承；结果 details shape 必须匹配。`pi.on("tool_call")` 只能改已有 params/拦截，不能加模型可见的新参数。计划放到 in-pi 扩展（受 injectInPi 锁控制）。
  - 悬停逻辑已按上面修复；如果后续还要调延迟/阈值可继续改 `hover-expand.ts` 常量。
  - 轻量提示：`Token 总结` 大数字排查时注意「本轮」= input+cacheWrite+output（不含 cacheRead）；工具输出很大会让下一次 input 变大（例如一次 39k 字符 bash 输出使下一轮 input 12995），不是累计前面的轮次。

### 3.11 0.0.34～0.0.35（讲解剧本 / tool-picker / custom 折叠）

- **讲解剧本（0.0.34，已提交 62a519b）**
  - 数据文件：`~/.pi/agent/tours/<项目名>-<路径哈希8位>/<tourId>.json`；不再放项目内 `.pi-tours`，不污染工作区，**不再创建隐藏 ref**。
  - 每帧独立绑定：`{ commit, file, line, endLine?, note, broken?, brokenReason? }`；整个 Tour 无全局 commit。
  - 创建（`vs_tour_create`）：AI 只给 `file/line/endLine?/note`，不传代码内容；要求工作区干净，按 HEAD 校验行号并给每帧绑定 HEAD commit。
  - 消费/播放：`src/bridge/tour/trace.ts` 用 `git diff --relative --no-color --no-ext-diff -U0 -M <commit> -- .` 对比旧 commit 与当前工作区：
    - 无改动覆盖目标行 → 按 hunk 位移算新行号；
    - 文件改名 → `-M` rename 探测新路径；
    - 目标行被改/删 → 先拿旧 commit 原始代码块在当前文件精确搜索（移动场景），找不到判 `broken`；
    - 工作区干净时 `refreshFrame` 回写新位置 + commit=当前 HEAD 并清 broken；工作区脏时只推导不落盘；
    - 播放器 `src/view/tour/player.ts` 打开**真实文件**、高亮范围、挂评论线程；坏帧自动跳过并警告；提前探测下一帧失效并提示；评论正文去掉了路径/提交提示行和作者名（author=""，controller 标签「剧本」）。
  - AI 工具 5 个：`vs_tour_list`（列表/outline/单帧完整 note）、`vs_tour_create`、`vs_tour_edit`（增量 ops：set_title / patch_step / replace_step / insert / append / delete / move；只改 note/标题/顺序/删除不需干净；改 file/line/endLine 或新增帧需干净并绑定 HEAD）、`vs_tour_play`（`vs-tour-play` entry）、`vs_tour_delete`。
  - 第四互斥面板「Pi 剧本」：`src/view/tours/*`、`webview-src/tours.{html,css,ts}`、`panel-switch` 加 `"tours"`、聊天按钮 `#btn-tours`、命令 `pi-bridge.showTours`；展示当前项目剧本/帧大纲/失效标记；卡片头部和分隔线可点击折叠；帧悬停显示 path:line-range + 锚点短哈希 + 提交说明（截断 40 字）；支持点击帧播放、播放/删除（模态确认）/刷新；面板顶部显示存储目录。
  - 工具输出长行限制：`webview-src/TS/chat/term-lines.ts` 新增 `wrapToolOutputLine / wrapToolOutputAnsi`，单行最多 400 字符（含 ...），超出显示 `...` 后换行继续，保留 ANSI 样式；`tool.ts` 的 bash/通用文本输出和 `pi-audit/src/ui.ts` 审核弹窗文本已接入。
  - 测试：`scripts/test/tour.test.ts`（8 项）覆盖绑定/无隐藏 ref、脏拒绝、行号位移、改删失效+修复、rename、脏工作区不回写、增量编辑、删除；总 180 项通过。

- **pi-tool-picker 工具勾选表单（0.0.35）**
  - 协议：RPC 的 `editor` 请求 title === `"pi-tool-picker"` 或 prefill 以 `@@pi-tool-picker@@` 开头，第二行起 JSON `{version,multiSelect,title,tools:[{name,description,enabled}]}`；回复 `value` 为每行一个工具名，取消 `cancelled:true`。
  - 新增 `src/bridge/tool-picker.ts`（`parseToolPicker / defaultToolNames / selectedToolNames`）+ `scripts/test/tool-picker.test.ts`（3 项）；解析失败/空工具退回普通 editor。
  - `src/view/interaction/host.ts` 识别后转成 `UiReq.toolPicker`（标题用载荷 title）；前端 `controls.ts` 渲染 checkbox/radio 表单、全选/全不选、已选数量；工具描述改为行 `title` 悬停显示（去掉行内描述高度）；提交返回选中工具名按原列表顺序换行拼接。
  - 工具行着色：系统内置（read/bash/powershell/edit/write/grep/find/ls）蓝色底，注入工具（vs_* / tool_detail_get）绿色底，其余默认；`pages.ts` 历史/确认页把答案显示为逗号列表。
  - `pub-type/backend-interaction-msg.d.ts` 增加 `ToolPickerReq/ToolPickerTool`；`webview-src/interaction.css` 增加 `.tool-picker/.tp-*` 样式。

- **custom 气泡默认折叠（0.0.35）**
  - `webview-src/TS/chat/custom-bubble.ts` 改为和压缩框同构：`createHead` + `data-open="false"` + `toggleBlockOpen` + `enableBlockToggle`；`[customType]` 作为可点击头部，正文 `.custom-body` 默认隐藏；`bubbles.css` 增加 `.bubble.custom[data-open="false"] .custom-body { display:none }`；紫色样式保留。

- **设置面板 settings.json 损坏保护（0.0.35）**
  - `src/pi/settings.ts` 新增 `readSettingsState()` 三态：`ok` / `missing`(ENOENT) / `invalid`(读失败、JSON 解析失败、根不是对象)；`readSettings()` 仅用于读取展示，坏文件返回空对象并警告。
  - `patchSettings()` 遇 `invalid` 直接抛错不写临时文件、不 rename；写入改为按字段**深合并**，只改 patch 里的字段，保留未知字段以及 `compaction`/`retry` 等嵌套对象的兄弟字段；`undefined` 表示删字段。
  - `postSettings` 推送 payload 增加 `locked: boolean` / `lockReason: string | null`；前端 `settings.html/css/ts` 在锁定态显示红色警告条、禁用设置区所有 input/select/textarea/button（「重新读取」保留可用），保存按钮始终禁用；`actions.save()` 在任何写入前先检查状态，坏文件时不写 pi settings 也不写 VS Code 配置。
  - 测试新增深合并保留嵌套兄弟字段、坏文件锁定不覆盖不写任何字段两项；总 182 项通过。

- **启动参数扩展 -e 归一化（0.0.35）**
  - `src/pi/client.ts` 的 `buildPiBootArgs` 新增 `extractExtensionArgs`：统一识别 `-e / --extension`、`--extension=...`、`-e=...` 以及设置列表里整段 `"-e /path"`；把所有扩展路径和内部 in-pi 扩展合并去重，统一输出连续 `-e <path>` 序列（内部扩展在前），其余额外参数原样保留；`--` 之后不解析。
  - 说明：pi CLI 的 `-e` 本身支持重复（每个 `-e` 只接一个路径，不能把两个路径塞进一个 `-e`），所以这里"合并"是扩展声明列表的归一化/去重，而不是压成一个 `-e`。
  - 测试新增 `buildPiBootArgs` 扩展合并/去重/整段字符串/`--` 边界用例；总 183 项通过。

- **插话/排队统一走 prompt（0.0.35 修复）**
  - 根因：pi RPC 的 `steer` / `follow_up` 明确不允许扩展命令（`/mode`、`/audit` 等会完全没效果）；只有 `prompt` 会识别扩展命令并立即执行，且 `prompt` 支持 `streamingBehavior: "steer" | "followUp"` 在流式期间排队。
  - `ChatHost.sendQueued` 改为统一发送 `{ type: "prompt", message, streamingBehavior: mode === "follow_up" ? "followUp" : "steer" }`。
  - 根据回执 `data.disposition` 决定是否入队：`queued` 才加入 `queueItems`；`handled`（扩展命令被消费）/`started` 不生成排队项，避免假排队项永远不消失；失败仍回填输入区（用户来源）。
  - `switchQueueMode` 重发也走新 `sendQueued`；测试更新为检查 prompt+streamingBehavior，并新增扩展命令不要生成 queueState 的用例；总 184 项通过。

- **独立审核扩展 pi-audit（最近整理，未提交到 pi-bridge）**
  - 目录 `~/Projects/pi-audit`（独立项目，无 git 提交要求；软链到 `~/.pi/agent/extensions/pi-audit`）；旧 `my_pi_plugin` 已禁用。
  - 配置数据目录 `~/.pi/agent/audit/`：`modes.json`（模式 + defaultMode）、`paths.json`（读黑名单/写白名单 + tools 声明）、`sessions.json`（每会话当前模式，`/mode` 写）、`session-overrides.json`（每会话路径放宽：readAllow/writeAllow/readDeny/writeDeny）。
  - `modes.json` 新格式：`defaultMode` 指向 `modes[].name`；`modes` 是数组；只有 `desc`（已删 `description`）；`descOnly:true` 只注入 desc，否则注入 desc + 模式名 + 默认状态 + 工具规则 + bash 命令规则；`tools` 为工具名→三态；`bash` 为**命令名→三态**（不再支持 match/通配符/参数级规则；复合命令多命中取最严 ask/deny）；未命中：bash 走 tools.bash → default，其他工具 tools[名] → default。旧字典格式会自动迁移。
  - `paths.json` 的 `tools` 也支持键通配符（如 `repo*`）：精确名优先 → 更具体通配符（非通配字符更多）→ 配置顺序；`access` 表示字段按 read 规则还是 write 规则审（bash 特殊）。
  - AI 注入：session_start 首次注入 `audit-notice`（模式+全局路径规则，不含本次会话放宽；判断历史是否已有 audit-notice 跳过）；后续仅在 `/mode` 切换/重置、路径「放宽权限」时追加单次增量消息；无指纹/无 notified 字段。
  - 审核弹窗：工具/命令阶段 ask 选项「仅本次放行/拒绝」；路径阶段 ask 选项「仅本次放行/拒绝/放宽权限」；无 UI 默认拒绝。误判记住已砍掉；bash 路径提取当前为保守 token 提取（重定向+常见文件命令参数）。
  - 测试：`cd ~/Projects/pi-audit && npm test` 当前 15 项通过；配置/代码改动需重启 pi 后生效。

### 3.12 估算缓存数据库结构自查（0.0.36 后）

- **原问题**：`estimate-store.ts` 单体同时管 DDL、版本、prepared statements、CRUD、文件清理；schema 与估算口径共用一个 `meta.version`；坏库只抛错降级为永久无缓存；事务模板重复；`pruneMissing` 在写事务里做 fs 检查；计算层依赖具体 SQLite 类；controller 直接管 DB 路径/打开/清理。
- **拆分结果**：
  - `src/bridge/estimate/types.ts`：`CachedEstimateRow` + `EstimateCache` 窄端口（计算层只依赖读/批量写）。
  - `src/bridge/estimate/schema.ts`：DDL、`SCHEMA_VERSION` / `ESTIMATE_VERSION` 分离、`configureDatabase`（WAL/foreign_keys/busy_timeout）、`withTransaction`、旧库迁移（保留同口径缓存，剔除 legacy `version`）。
  - `src/bridge/estimate/store.ts`：`EstimateStore implements EstimateCache`，prepared statements CRUD、指纹校验、`updated_at` 冲突更新、`pruneMissing` 先筛选再事务删除；构造失败关闭连接。
  - `src/bridge/estimate/open.ts`：`openEstimateStore`；仅对 SQLITE_CORRUPT(11)/NOTADB(26) 隔离备份重建，其他错误抛出。
  - `src/view/session/estimate-cache.ts`：缓存生命周期服务（路径/恢复/启动清理/关闭/降级）；`SessionController` 不再直接碰 DB 细节。
  - `src/bridge/replay-estimate.ts`：改依赖 `EstimateCache` 接口；合并重复的输入气泡估算分支，删除无效循环。
  - 测试拆出 `scripts/test/estimate-store.test.ts`（CRUD/旧库迁移/口径失效/坏库重建），`token-estimate.test.ts` 聚焦纯估算与重放；总 188 项通过。
- **未做/后续**：`sessions.updated_at` 目前只更新不做按时间淘汰；缓存容量上限/批量写入优化可后续需要时再加。

### 3.13 结构清理（0.0.38）

- **删除死代码**：`src/view/walkthrough/`（index/locate/tour-player，约 843 行）已完全被 `src/bridge/tour/*` + `src/view/tour/player.ts` 取代，整目录删除。
- **统一会话目录解析**：解析链唯一实现收口到 `pi-env.resolveSessionRoot`（CLI --session-dir > PI_CODING_AGENT_SESSION_DIR > settings.sessionDir > 默认）；`pi/settings.ts` 只做当前 agentDir 适配；删除未使用的 `resolveSessionsDir`。
- **tour 子系统目录化**：`src/bridge/tour.ts` + `tour-git.ts` + `tour-trace.ts` + `tour-types.ts` 拆成 `src/bridge/tour/{types,storage,create,edit,refresh,play-entry,git,trace,index}.ts`；`tsconfig.in-pi.json` 改为 `src/bridge/tour/**/*.ts`。
- **main.ts 拆装配与接线**：`src/main.ts` 从 490 行降到约 307 行；事件路由移到 `src/app/wire-pi-events.ts`，命令注册到 `src/app/wire-commands.ts`，配置/in-pi 监听到 `src/app/wire-watchers.ts`。事件处理顺序、命令清单、监听项均与原实现逐项对照。
- **ChatHost 拆分**：704 行降到约 320 行；队列状态与发送抽到 `view/chat/queue.ts`（ChatQueue），模型/思考/价格/状态栏偏好抽到 `model-controls.ts`（ModelControls），reloadPi/changeCwd 抽到 `lifecycle.ts`（ChatLifecycle）；`handle` 路由和跨模块不变量保留在 `ChatHost`。
- **SessionController 拆分**：重放/压缩重建/历史模式切换抽到 `view/session/replay.ts`（SessionReplay）；controller 从 457 行降到约 321 行，继续负责装配、pending session、标题与用量。
- **验证**：`npm run compile` 通过；`npm test` 190 项全过（新增 resolveSessionRoot 优先级测试）。未做拆分：`pi/client.ts`、`bridge/format-backend.ts`、`view/session/actions.ts` 仍为单一职责较大的内聚实现，后续有实际改动再做。

### 3.14 输入框滚动与交互页“提交后中断”（0.0.39）

- **输入框滚动边界修复**：
  - 根因：`#input` CSS 写死 `max-height:180px`，而 JS 用 `inputMaxRows × lineHeight` 算最大高度；字号变大后 JS 上限 >180px，CSS 先把盒子截短，JS 仍按理论 maxH 判断“不滚动”→ 内容被裁掉无滚动条（内容很多超过理论 maxH 时才滚动）。
  - 修复：移除 CSS 写死 `max-height`，由 JS 统一写 `height`；`format.ts` 新增 `computeInputHeight`；设置高度后以实际 `scrollHeight > clientHeight` 判断 `overflow-y`。新增 `scripts/test/input-grow.test.ts`。
- **交互页可选“本轮交互提交后立即中断”**：
  - 交互页底部新增默认不勾选、不持久化的 checkbox；未勾选行为不变。
  - 勾选后最后一个答案的 `uiResponse` 带 `interruptAfter: true`；宿主在把答复交给 pi **之前**先执行 `clear_queue` 并把用户插话回填输入区，再登记 `AfterTurnAbort`。
  - 中断时机：有活动工具时等全部 `tool_execution_end` 完成；无工具时等本轮 `turn_end`；若 `agent_settled` 先到则取消（本轮自然结束）。随后 `ChatHost.abortNow()` 再走统一中断（队列为空跳过 `clear_queue` 往返，尽快发 pi abort）。
  - 覆盖测试：`scripts/test/after-turn-abort.test.ts`（单/并行工具、turn_end、settled 取消、空闲忽略）、`chat-host.test.ts`（先清队列回填、工具结束后才 abort）。

### 3.15 编辑器右键注入选中行（0.0.40）

- `package.json`：新增 `pi-bridge.insertSelectionToInput` 命令、`pi-bridge.editorContext` 子菜单（label = `pi-bridge-vs`）；`editor/context` 中注册子菜单（`editorTextFocus`，`9_cutcopypaste@10`），子菜单内一项「注入到输入框」。
- `src/view/editor-snippet.ts`：纯格式化 `formatEditorSnippet` —— 输出 `` `相对路径` 第 N 行：`` / `` `相对路径` 第 N-M 行：`` + Markdown 代码块；内容含反引号时自动加长围栏；`plaintext` 不带语言标记。
- `src/view/editor-context.ts`：`buildEditorSnippet` 取活动编辑器 primary selection；无选区取当前行；多行选区按整行，选到下一行行首自动收掉空尾；路径用 `workspace.asRelativePath(..., false)`，未命名文档用 `fileName`。
- `src/view/chat/index.ts`：新增 `Chat.insertToInput(text)`，webview 未 ready 时暂存并在 ready 后补发，避免右键注入丢失。
- `src/app/wire-commands.ts`：注册命令，取活动编辑器生成片段并注入聊天输入框（自动聚焦）。
- 测试：`scripts/test/editor-context.test.ts` 覆盖单行/多行/路径/语言/反引号围栏/plaintext。

### 3.16 Markdown 渲染与高亮（调研结论）

- **聊天面板结构渲染**：`webview-src/TS/chat/marked-setup.ts` + `markdown.ts`（marked 自定义 renderer、代码块外框/语言标签/复制、Mermaid、KaTeX、HTML 白名单、流式块切分）；结构行为可在这里改。
- **聊天面板语法高亮**：`webview-src/TS/chat/highlight.ts` 用 Shiki；主题由 `src/pi/theme-loader.ts` 读取当前 VS Code 主题并随 `theme` 消息下发（兜底 dark-plus/light-plus），所以高亮颜色目前自动跟随 VS Code 主题，没有独立设置；需要时可加独立代码主题/颜色覆盖。
- **终端 pi TUI**：Markdown 渲染/语法高亮是 pi 原生（不是本扩展）；颜色来自 pi 主题的 `syntax*` / `md*` token，默认 `system` 主题从终端 ANSI 颜色推导；可通过 `/settings` 或 pi settings 的 `theme`、自定义 `<agent-dir>/themes/*.json` 调整。

### 3.17 评论线程操作按钮移到标题栏（0.0.41）

- 根因：`pi-bridge.proposalAccept / proposalReject` 原先挂在 `comments/commentThread/context`，VS Code 会把它们渲染成回复框的 form actions；回复框空内容失焦会自动收起 `.comment-form-container.expand`，按钮在 `click` 到达前就被隐藏，导致点击外面或点这两个按钮都“收起来”，按钮失效。
- 修复：`comments/commentThread/context` 只保留 `proposalReply`（回复提交命令）；`proposalAccept / proposalReject` 移到 `comments/commentThread/title` 标题栏 action bar，并补 `icon: $(check) / $(close)`（标题栏按图标渲染，带 tooltip 标题）。
- 权限条件保持：接受只在 `commentThread == pi-bridge-proposal-ready` 显示；拒绝控制器下始终显示。单提案兜底仍用 `proposal.getCurrentProposalId()`。
- 注释更新：`src/view/proposal-comments.ts` 说明不要把操作按钮放进回复框 form actions，避免回归。
- 剧本帧同样修复：VS Code 默认 `comments.maxHeight=true` 给评论正文加 `.comment-body-max-height { max-height: 20em }` 内滚容器；`TourPlayer.buildBody` 原来把「上一帧/下一帧/退出」链接追加在长讲解末尾，被 20em 截断后滚不出来也点不到。现在正文只放讲解，翻页/退出移到 `comments/commentThread/title`（补图标 `arrow-left/arrow-right/close`）；线程 `contextValue` 按帧位置设 `pi-bridge-tour-single/first/mid/last`，标题栏按 `when` 隐藏不存在的上一帧/下一帧。
- 评论正文不截断：VS Code 的 20em 限制来自官方配置 `comments.maxHeight`（boolean，默认 true，没有“数值”可调；false = 取消限高随编辑器展开）。`TourPlayer.ensureCommentBodyUncapped()` 在播放前自动把 `comments.maxHeight` 写入用户设置 false，用户无需找配置；工作区显式覆盖 true 时只告警、不改项目文件。注意这是 VS Code 全局设置，会影响所有评论区，但可彻底消除内滚截断。

### 3.18 提案自动支持创建新文件（0.0.42）

- 模型无需额外 mode 参数，`vs_propose` 自动判定：`file` 已存在 → 行级编辑（必须给 `startLine`）；`file` 不存在（ENOENT）→ 新建文件提案（`newText` 为新文件完整内容，忽略 startLine/endLine）。
- 工具描述/promptGuidelines 已写清：新建文件也走 `vs_propose`、不要用 `write` 直接落盘；宿主会先创建文件供编辑器中评论线程审核；接受保留文件，拒绝删除新建文件。
- `ProposalPayload.mode: "edit" | "create"`（内部字段；旧条目无 mode 兼容为 edit）；`create` 的 startLine/endLine 固定 1/1、oldText 为空、baseHash 为新内容哈希；`applyProposal` 对 create 拒绝按行替换；决策消息区分新文件已创建/已删除。
- 宿主 `ProposalComments`：`show(create)` 先 `createDirectory + writeFile` 创建真实文件再挂评论线程（校验文件不存在）；`accept` 保留文件并保存未保存改动；`reject` / 被新提案替换时删除创建出来的文件；create 不做编辑哈希失效判定。
- 加 `path.relative` 工作区越界校验；新增提案测试覆盖新建草稿/自动判定/既有文件缺 startLine 报错/路径越界；测试 202 项（201 通过，1 项本地模型不可达跳过）。

### 3.19 提案评论正文「说明 / Diff」互斥 tab（0.0.43）

- 撤销上一版自造的 `TextEditorDecorationType after` 行内预览（把多行新增用 `⏎` 拼成一行，效果错误；VS Code 公开 API 没有普通文本编辑器的真正 inline diff，内部 chat editing/inline chat diff 未开放，`customEditorDiffs` 是 proposed 且仅 custom editor）。
- `ProposalComments` 正文只放一个切换链接（Markdown command link + `isTrusted.enabledCommands`）：文案显示当前视图与下一次切换目标，点击通过 `pi-bridge.proposalToggleView` 在 `说明` / `Diff` 之间来回互斥切换，同一评论线程内更新，不额外打开 diff 标签。
- Diff 视图恢复完整 `diff` 代码块；说明视图只显示 explanation；顶部保留文件位置/新建文件标记；接受/拒绝仍在标题栏。
- 删除 `src/view/proposal-decorations.ts` 及 `buildProposalDecorationPlan` 相关代码/测试。
- 测试 202 项（201 通过，1 项本地模型不可达跳过）。

### 3.20 提案支持 oldText 唯一定位（0.0.43）

- 现有文件编辑支持两种定位方式（二选一，不可同时给）：
  - `oldText`：要替换的原文片段（LF 归一化后精确匹配，必须全文件唯一）；找不到或匹配到多处直接报错，提示补更多上下文；`newText` 替换该片段。
  - `startLine/endLine`：1-based 行范围（`endLine` 可省）；`newText` 替换整段行（空串删除）。
- `vs_propose` 参数新增 `oldText?`，在 in-pi 当场校验唯一性；工具描述/promptGuidelines 已写清优先用 oldText（不用记行号）、歧义直接报错、不要与行号混用。
- `ProposalPayload` 新增 `locate: "range" | "text"`（旧条目缺失兼容为 range）；`locate=text` 的 `oldText` 存匹配原文、`startLine/endLine` 为匹配覆盖范围，`applyProposal` 按唯一原文精确替换并保留文件 EOL（CRLF/LF）。
- 新增 `locateProposalText()` 纯函数与测试（唯一/多行/CRLF/重复/缺失/空串），in-pi 测试新增 oldText 成功/重复报错/缺失报错/与行号混用报错；测试 204 项（203 通过，1 项本地模型不可达跳过）。

### 3.21 提案讨论展示规则（0.0.43）

- 评论正文的讨论内容只在 `Diff` 视图显示；切到 `说明` 视图时只保留提案讲解，不显示讨论。
- 讨论自动展示**当前最新一轮**：`handleReply` 新提问 / `answerPendingDiscussion` 回答到达时自动把视图切回 `Diff` 并刷新；历史轮次仍保留在内存 `discussion` 里（模型上下文不受影响，界面只显示最后一轮）。
- 未回答完的提问只显示提问；回答回填后同一轮自动补齐「你 + Pi」两条。

### 3.22 提案按钮与旧设置清理（0.0.43）

- 删除两个旧提案设置：`pi-bridge.proposal.autoReveal`、`pi-bridge.proposal.revealNext`（从 package.json 移除并重跑 `npm run gen:settings`）；`ProposalComments.show` 现在总是自动跳到目标位置。
- 保留 `pi-bridge.proposal.requestOnDecision`，把控制放到提案评论正文：视图切换按钮后面新增一个按钮，点击写回该设置（`writeVscodeSetting`），文案是**动作指向**：
  - 当前开启（决策后立刻发请求）→ 显示「决策后不自动发请求」
  - 当前关闭（只注入上下文）→ 显示「决策后立即发请求」
- 设置变化会触发评论线程刷新（`onDidChangeConfiguration` 监听）；按钮与视图切换同一行，命令 `pi-bridge.proposalToggleRequest`。
- 讨论简化：`discussion` 从数组改为单个最新轮次（`DiscussionEntry | undefined` + `pendingAnswer`），不再保存/关心旧轮次；仍只在 Diff 视图显示。

### 3.23 提案按会话持久化与恢复（0.0.43）

- 单例是**会话级**：每个会话最多一个待审提案；切会话时只显示该会话自己的待审提案。
- 存储直接复用 pi 会话 JSONL，不另存 sidecar：
  - `vs-proposal`：pi.appendEntry 写入 `type=custom,customType=vs-proposal`
  - `vs-proposal-decision`：pi.sendMessage 写入 `type=custom_message,details=ProposalDecision`
  - 新增 `src/bridge/proposal-session.ts`：沿 parentId 活跃路径取最新 `vs-proposal`，若尚无同 ID 的 decision 则恢复；旧条目无 locate 兼容 range。
- 恢复时机：会话加载/切换时（SessionReplay.replay → SessionController.onSessionDisplayed → ProposalComments.onSessionDisplayed）；空会话/新建/changeCwd 调 `clearCurrent` 清卡片；切走不删除已创建的新建文件（切回来可恢复），只有拒绝才删。
- 实时提案到达时通过 `sessions.resolveActiveSessionFile()`（get_state / rendered / pending）绑定到当前会话；同会话替换旧 create 提案仍清理旧文件。
- 恢复提案在 pi 未启动时接受/拒绝：`ChatHost.sendProposalDecision` 先 `applyPendingSession()` 并允许 pi 懒启动（用户动作触发），决定会写进会话 JSONL；本进程内 `decided` 集合兜底阻止落盘前恢复竞态。
- 新增 `pendingProposalFromSessionText` 单测（未决/已决/最新替换/分支活跃路径/坏行）；测试 205 项（204 通过，1 项本地模型不可达跳过）。

---

## 4. 当前配置要点（用户环境）

- 用户 codium 设置里可能含旧 `pi-bridge.style.*FontSize`（已不识别，可删）；新字号设置 `pi-bridge.font.*`。
- `pi-bridge.style.showTokenSummary` 默认 true；`tokenSummaryShareWarnPct` 默认 1（占比 > 阈值标红）；旧 `tokenSummaryHoverExpand` 已移除，改由 `hoverExpand` 控制。
- `pi-bridge.style.hoverExpand` 默认 `["tokenSummary"]`（可选 thinking/tool/compaction/tokenSummary）；`thinkCollapsed/toolCollapsed/toolFold` 已迁到「收缩与悬停」分类。
- `pi-bridge.input.insertMode` 默认 `steer`（可选 `follow_up`）。
- `pi-bridge.font.code` 默认 `-1`（正文 MD 代码块字号相对主字号 px）。
- `pi-bridge.launch.injectInPi` 默认 `false`（in-pi 扩展注入总开关/锁）。
- 状态栏 `pi-bridge.status.{itemCount=4,itemWidth=112,blacklist=[],priority=[]}`。
- 之前已有：`pi-bridge.notice.onAgentDone:"vscode"`、`sessions.scope:"current"`、`sessions.showFullHistory:true`、`style.inputWidth:80`、`inputMinRows:3`、`centerColumn:true`、`toolCollapsed:true`、`toolFold`、`debug.bufferSize:"3000"`、`inputBottomGap:50`、`debug.collapse` 等。
- 用户 pi 设置 `~/.pi/agent/settings.json` 已更新：`defaultTools:["+tool_detail_get"]`、`toolDetail.alwaysEnabled:[md_inspect,ask_user_question,md_edit,sudo_run,vs_propose,vs_pause]`；旧 `toolSearch` 键兼容但已迁移。
- 插件 `pi-tool-detail` 行为：白名单（core + alwaysEnabled + 自身）完整声明/规则；非白名单顶部仍一句短目录，完整声明/rules 收起；`tool_detail_get({name})` 精确单个名字返回完整描述+参数 Schema+规则；取回后由 pi 的 active 工具机制把声明作为追加 system 更新送下一次请求；无模糊/批量/“解锁”文案；规则不回到 `<rules>`。

---

## 5. 测试 / 验证

- `npm run compile`（10 步，**mermaid 入口在 `scripts/f5/build-webview-ts.mjs` 中必须启用**，产出 `dist/webview/mermaid.js`）
- `npm test`（205 项：本地模型不可达时 1 项跳过；node:sqlite 会打 ExperimentalWarning，正常）
- **每次改完都要 `npm run pack`**（0.0.41 起）；pack 后需完全退出 codium 重开
- `npm run test:e2e:proposal`（真实 pi，vs_pause 包装 vs_propose）
- `docs/HANDOFF.md` 需要持续更新；每次改完打包只跑 `npm run pack`
- `npm run test:e2e:tool-cache`
- 诊断脚本：`/home/liuqingxue/workspace/diag-tool-detail-prompts.mjs --with-plugin`、`diag-proposal-decision.mjs [--trigger]`

---

## 6. 待办 / 已知限制

- 评论线程按钮布局（提案 + 剧本）：操作按钮一律放 `comments/commentThread/title`（标题栏只能 16px 图标）。**不要把关键按钮放进 `comments/commentThread/context` form actions 或评论正文**：前者空回复失焦会收起并在 click 前消失；后者被 VS Code 默认 20em `max-height` 内滚截断。
- 实时消息估算仅在前端计算；webview 销毁/配置重画时通过 `snapshot-estimates.ts` 用快照补；未写入 SQLite（历史读取时才缓存）。若要“实时也入缓存”可后续让宿主计算。
- 会话面板多选暂只选择 + 右键批量导出/删除/复制路径；没有面板工具栏批量动作按钮，用户说“先只做选择/右键批量”。
- 设置面板 `renderSettings` 每次全量重建（保留 collapsedState/scroll）；如需更细粒度可改增量更新。
- 旧的 `pi-bridge.debug.bufferSize` 是 string 还是 number、`compact` 30s 超时等旧待办仍存在。
- RPC pi 不热加载配置/模型/prompt/扩展：改 pi settings 后需要 `⟳` 重启或 reload；设置面板保存只清 dirty，不重画。
- `docs/HANDOFF.md` 即本文件，后续改动记得更新。
- 新一轮方向：阅读保护（输出阈值/截断）尚未实现；模式/路径权限的扩展化问题仅调研未动代码。
- 讲解剧本目前用真实文件 + git diff 重定位；跨文件搬移/大重构默认判失效（旧代码块同文件精确搜索兜底）；如需跨文件搜索可再议。
- pi-audit 的 bash 路径提取仍是保守 token 级；路径审核的 `paths.json` 读黑名单/写白名单默认值可继续调。
