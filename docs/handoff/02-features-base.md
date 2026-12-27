# 0.0.24 ~ 0.0.29 特性记录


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
