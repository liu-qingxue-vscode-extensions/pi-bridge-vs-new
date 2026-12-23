# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当“要做哪些事”的参考，不照抄结构）
> 功能清单: `docs/PORTING.md`；架构: `docs/ARCHITECTURE.md`
> 当前提交: `85976e6 0.0.32`（顶栏 pi 状态 + 状态事实归约系统 + 顶栏比例布局 + 电池占位 + 交互中断优先取消）
> 待提交: `0.0.33`（悬停收起修复 + 正文 MD 代码块字号配置 + CWD 无工作区用 ~ 兜底）
> 前序提交: `7895910 0.0.31`（统一收缩/悬停 + 收缩与悬停分类）、`0bd08c7 0.0.30`（in-pi 锁 + 状态板优先级/拖拽 + 下拉板高度记忆/锁定 + 调试日志收敛）、`84be0b8 0.0.29`、`3466776 0.0.28`、`d4c1080 0.0.27`
> 工作区有未提交改动（重点见 3.10；169 单测通过；**不自动 pack**，用户自己 F5/明确要求时再 pack；pack 后需完全退出 codium 重开）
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
7. 每块 `npm run compile` + `npm test` 全绿即可；**用户已明确说以后不要 npm run pack**（他自己 F5 编译测试），除非他明确要求打包。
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
    replay-estimate.ts   历史块级估算 + 缓存读取/写入；输入块按下一回答模型、输出块按本回答模型
    estimate-store.ts    SQLite 估算缓存（node:sqlite，globalStorage/token-estimates.sqlite）
    token-estimate.ts    共享纯估算函数（estimateTokens/cost/system/hash；后端与 webview 共用）
    session-file.ts      读会话 jsonl（活跃路径/压缩/完整历史；附加 entryId/provider）
    system-context.ts    role=system 解析
    proposal.ts          单提案 + 决策协议
  view/
    chat/ host.ts        ChatHost（sendProposalDecision 等）
         state.ts        ChatState 权威状态（bubbles/notices/statusOrder+statusTexts）
         index.ts        Chat webview view（focusInput 带 ready 等待）
    proposal-comments.ts 提案评论线程（VS Code Comments API）
    settings/            设置在编辑器区面板（vscode-settings.ts 从 package.json 生成 VS Code 分组）
    session/             会话面板后端：actions.ts / controller.ts / host.ts / remove.ts / transfer.ts
    style-config.ts      设置→CSS 变量（字号、字号增减、状态栏 itemCount/itemWidth/blacklist 等）
    html-loader.ts       读 HTML 注入 CSP/资源/主字号 base style
  main.ts                装配（commands/菜单/配置监听）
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
  test/token-estimate.test.ts / chat-state / format-backend / settings / replay / session-* 等（161）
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
- **SQLite 缓存** (`estimate-store.ts`, `node:sqlite`, Electron Node 24.21 可用)：
  - 表 `meta(version)` / `sessions(path, updated_at)` / `block_estimates(session_path, entry_id, block_key, content_hash, input_tokens, output_tokens, thinking_tokens)`；`ESTIMATE_VERSION` 变更清库。
  - 只缓存 token 数，不缓存费用（价格变化不影响）。
  - 压缩视图/完整历史共用块缓存：只补缺失块；会话刷新时 `pruneMissing()` 按文件存在性级联删会话行；启动时也清一次。
  - 缓存写失败不影响渲染。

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
- **估算缓存**：`ESTIMATE_VERSION` 已从 1 升到 2（旧缓存作废）；当前 DB 路径 `~/.config/VSCodium/User/globalStorage/liu-qingxue.pi-bridge-vs/token-estimates.sqlite`，已清空过一次，重开会话自动重算。
- **Token 总结占比标红**：配置 `pi-bridge.style.tokenSummaryShareWarnPct`（Token 总结分类，默认 1，0–100）；超过阈值标题占比值与明细行标红；已有设置面板断言测试。
- **用户扩展 my_pi_plugin（模式/路径权限）数据位置**：
  - 全局默认配置：`~/.pi/agent/session-status/modes.json`、`~/.pi/agent/session-status/dir.json`（插件在 `~/.pi/agent/extensions/my_pi_plugin/`）。
  - 每会话实际状态不是独立文件，而是写在该会话 `.jsonl` 的 custom 条目里：`customType: "mode-guard-state"` / `"dir-guard-state"`（另有 `mode-guard-notice`/`dir-notice` 通知）。
  - 另：`~/.pi/agent/state/system-prompt-switch/sessions.json` 是另一插件按会话 UUID 记的 prompt 切换状态；`~/.pi/guard-audit.jsonl` 是审核日志；插件 `web/web-debug.log` 曾有 2.4G，已删。
- **后续方向（用户已提出，尚未实现）**：
  - 阅读保护：给原生工具加保护参数/阈值（bash/read/write 等）。pi 官方支持同名 `pi.registerTool({...})` 覆盖内置工具；可用 `createReadToolDefinition` / `createBashToolDefinition` 等工厂继承 schema/execute，`Type.Intersect` 追加参数，省略 render 槽自动继承内置渲染；promptSnippet/guidelines 不自动继承；结果 details shape 必须匹配。`pi.on("tool_call")` 只能改已有 params/拦截，不能加模型可见的新参数。计划放到 in-pi 扩展（受 injectInPi 锁控制）。
  - 悬停逻辑已按上面修复；如果后续还要调延迟/阈值可继续改 `hover-expand.ts` 常量。
  - 轻量提示：`Token 总结` 大数字排查时注意「本轮」= input+cacheWrite+output（不含 cacheRead）；工具输出很大会让下一次 input 变大（例如一次 39k 字符 bash 输出使下一轮 input 12995），不是累计前面的轮次。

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
- `npm test`（169 通过；node:sqlite 会打 ExperimentalWarning，正常）
- **不自动 `npm run pack`**：用户自己 F5 编译测试；只有他明确要求时才 pack（pack 后需完全退出 codium 重开）
- `npm run test:e2e:proposal`（真实 pi，vs_pause 包装 vs_propose）
- `docs/HANDOFF.md` 需要持续更新；打包只跑 `npm run pack`（用户明确要求时）
- `npm run test:e2e:tool-cache`
- 诊断脚本：`/home/liuqingxue/workspace/diag-tool-detail-prompts.mjs --with-plugin`、`diag-proposal-decision.mjs [--trigger]`

---

## 6. 待办 / 已知限制

- 提案评论线程按钮布局的 VS Code API 限制（稳定 Comments API 无法左右分组；`comments/comment/editorActions` 是 proposed 被忽略；标题栏只能 16px 图标）——用户已接受，不再折腾。
- 实时消息估算仅在前端计算；webview 销毁/配置重画时通过 `snapshot-estimates.ts` 用快照补；未写入 SQLite（历史读取时才缓存）。若要“实时也入缓存”可后续让宿主计算。
- 会话面板多选暂只选择 + 右键批量导出/删除/复制路径；没有面板工具栏批量动作按钮，用户说“先只做选择/右键批量”。
- 设置面板 `renderSettings` 每次全量重建（保留 collapsedState/scroll）；如需更细粒度可改增量更新。
- 旧的 `pi-bridge.debug.bufferSize` 是 string 还是 number、`compact` 30s 超时等旧待办仍存在。
- RPC pi 不热加载配置/模型/prompt/扩展：改 pi settings 后需要 `⟳` 重启或 reload；设置面板保存只清 dirty，不重画。
- `docs/HANDOFF.md` 即本文件，后续改动记得更新。
- 新一轮方向：阅读保护（输出阈值/截断）尚未实现；模式/路径权限的扩展化问题仅调研未动代码。
- 待提交改动（0.0.33）包括：悬停延迟/收起/点击收起修复、MD 代码块字号配置、CWD 兜底。
