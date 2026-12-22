# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当“要做哪些事”的参考，不照抄结构）
> 功能清单: `docs/PORTING.md`；架构: `docs/ARCHITECTURE.md`
> 当前提交: `5b1cd22 0.0.26`（状态栏/通知栏布局/设置保存判断/会话多选/快捷键）
> 前序提交: `e9698d6 0.0.25`（统一字号）、`d2ff3df 0.0.24`（估算+缓存+Token总结块）、`c267c19 0.0.23`、`0cffb38 0.0.22`
> 工作区干净（161 单测通过 + `npm run pack` 已验证）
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
7. 每块 `npm run compile` + `npm test` 全绿 → `npm run pack` 给用户验收。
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

### 3.3 Token 总结块（真实 usage，0.0.24）

- 每次模型回答末尾追加 `.bubble-wrap.usage`（`createUsageBubble`）：
  - 形态像思考块，**默认收起，悬停整块展开**（`.bubble-wrap.usage:hover`），不是点击折叠；
  - 标题：`Token 总结（合计 N tokens · 费用 ¥X）`；
  - 每行左对齐、hover 高亮：模型 / 未缓存输入 / 缓存读 / 缓存写（含 1h 细分）/ 输出 / 其中思考 / 其中图片输出 / 合计 / 费用（标“模型真实账单/价目表估算”）/ 耗时 / 输出速度；
  - 条件显示：输入/缓存/思考/图片 >0 才显示；输出/合计常显；费用有就显示（显示 0）；耗时/速度有才显示。
- 历史 replay `readUsage` 补齐 `cacheWrite1h/imageOutput/完整 cost/totalFromProvider`；`durationMs` 通过 `endBubble` 可选字段带到快照。
- 开关：`pi-bridge.style.showTokenSummary`（默认 true；class 通过 styleVars `--pi-show-token-summary`，关闭只保留块估算）。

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

### 3.5 顶部通知栏布局（0.0.26）

- `#top-area` DOM 顺序改为：`#status-bar`（状态行）→ `#app-toolbar`（按钮行）→ `#notice-toolbar`（通知/清空）→ `#notice-panel`（通知列表）。
- 展开通知板时，状态行和按钮行位置完全不动；通知工具栏在按钮行下方高度从 0 展开；收起高度 0。之前把 `#notice-toolbar` 放在最上面会把两行顶下去，已修正。

### 3.6 设置面板（0.0.26 + 0.0.25/24）

- 嵌套分组缩进：`addGroup` 按层级给标题和字段行都设 `paddingLeft = 12 + depth*14`（0 层不变；不要只给 body padding，否则子标题会没缩进）。
- `renderSettings` 保留 `collapsedState`（路径 key）和 `settingsBody.scrollTop`，保存/重读重画后展开状态和滚动位置不丢。
- **Ctrl+S / Cmd+S** 保存；保存按钮 title `保存 (Ctrl+S)`。
- 保存分流判断（`src/view/settings/actions.ts`）：
  - 含 pi 设置（非 `pi-bridge.*`）→ 写 `settings.json`、必要时 `onSessionDirChanged`、`postSettings()` 重读重画；
  - 仅 VS Code 设置（`pi-bridge.*`）→ 只 `writeVscodeSetting`，不碰 pi settings、不重读重画；通过 `postPanel("settingsSaved",{keys})` 回执，前端只清对应 dirty 和行状态；
  - 混合修改走 pi 重载路径。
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

---

## 4. 当前配置要点（用户环境）

- 用户 codium 设置里可能含旧 `pi-bridge.style.*FontSize`（已不识别，可删）；新字号设置 `pi-bridge.font.*`。
- `pi-bridge.style.showTokenSummary` 默认 true（Token 总结开关）；`pi-bridge.style.tokenSummaryHoverExpand` 默认 true（false = 点击展开/收起）。
- 状态栏 `pi-bridge.status.{itemCount=4,itemWidth=112,blacklist=[]}`。
- 之前已有：`pi-bridge.notice.onAgentDone:"vscode"`、`sessions.scope:"current"`、`sessions.showFullHistory:true`、`style.inputWidth:80`、`inputMinRows:3`、`centerColumn:true`、`toolCollapsed:true`、`toolFold`、`debug.bufferSize:"3000"`、`inputBottomGap:50`、`debug.collapse` 等。
- 用户 pi 设置 `~/.pi/agent/settings.json` 已更新：`defaultTools:["+tool_detail_get"]`、`toolDetail.alwaysEnabled:[md_inspect,ask_user_question,md_edit,sudo_run,vs_propose,vs_pause]`；旧 `toolSearch` 键兼容但已迁移。
- 插件 `pi-tool-detail` 行为：白名单（core + alwaysEnabled + 自身）完整声明/规则；非白名单顶部仍一句短目录，完整声明/rules 收起；`tool_detail_get({name})` 精确单个名字返回完整描述+参数 Schema+规则；取回后由 pi 的 active 工具机制把声明作为追加 system 更新送下一次请求；无模糊/批量/“解锁”文案；规则不回到 `<rules>`。

---

## 5. 测试 / 验证

- `npm run compile`（10 步，**mermaid 入口在 `scripts/f5/build-webview-ts.mjs` 中必须启用**，产出 `dist/webview/mermaid.js`）
- `npm test`（161 通过；node:sqlite 会打 ExperimentalWarning，正常）
- `npm run pack`（改变后必须执行并让用户完全退出 codium 重开）
- `npm run test:e2e:proposal`（真实 pi，vs_pause 包装 vs_propose）
- `npm run test:e2e:tool-cache`
- 诊断脚本：`/home/liuqingxue/workspace/diag-tool-detail-prompts.mjs --with-plugin`、`diag-proposal-decision.mjs [--trigger]`

---

## 6. 待办 / 已知限制

- 提案评论线程按钮布局的 VS Code API 限制（稳定 Comments API 无法左右分组；`comments/comment/editorActions` 是 proposed 被忽略；标题栏只能 16px 图标）——用户已接受，不再折腾。
- 实时消息估算仅在前端计算；webview 销毁/配置重画时通过 `snapshot-estimates.ts` 用快照补；未写入 SQLite（历史读取时才缓存）。若要“实时也入缓存”可后续让宿主计算。
- 会话面板多选暂只选择 + 右键批量导出/删除/复制路径；没有面板工具栏批量动作按钮，用户说“先只做选择/右键批量”。
- 设置面板 `renderSettings` 每次全量重建（保留 collapsedState/scroll）；如需更细粒度可改增量更新。
- 旧的 `pi-bridge.debug.bufferSize` 是 string 还是 number、`compact` 30s 超时等旧待办仍存在。
- `docs/HANDOFF.md` 即本文件，后续改动记得更新。
