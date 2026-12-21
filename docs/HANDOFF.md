# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当**要做哪些事**的参考，不照抄结构）
> 详细功能清单见 `docs/PORTING.md`（✅已接 / ⬜未接 / ❌待设计）
> 当前进度：①~⑦ 全部接通并测过；⑧ 做了一部分（见 §3）；⑨ in-pi / 提案未开始（先设计再写）
> 最近提交：0.0.17；工作区有未提交改动（见 §3 末尾）

---

## 1. 硬性约定（用户反复强调，别破坏）

1. **冷启动只能由用户动作触发**：发消息 / 敲斜杠 / 切模型 / 点重载 / 改 cwd / 切会话（用户动作）……
   打开面板、webview ready、看快照、`replay`、打开调试板 **绝不能** 拉起 pi。
2. **状态只放事实**：`proc / ready / lastErr / state`；没有 timer/resolve 挂在状态上。
3. **事件只有一个出口**：`PiClient.onEvent(PiAllEvent)`（协议事件 + 本地事件 stderr/pi_exit/… 一条流）。
4. **类型规则**：
   - 内部/自己产生的字段**必填**，空值用 `null`；只有外部输入边界（pi 事件、磁盘 JSON、webview 原始消息）才用 `?`/unknown + 运行时校验。
   - 类型从 `pub-type` 派生，不手写第二份；`pub-type` 全是 `.d.ts` → 转发必须 `export type * from "*.js"`（否则 esbuild 找不到运行时模块）。
   - **不要 `as`**（测试构造假数据等极少数地方除外）。
5. 单文件尽量 < 400 行；注释简洁中文；长篇决策写文档。
6. **不要提交 Git**；可以给用户建议 commit message。改完通常要 `npm run pack` 安装给用户验收。
7. 每完成一块：`npm run compile` 全绿（8 步）+ `npm test` 全绿；先补单测。
8. 用户提**可行性/认识确认**问题 → 立刻回答事实，不要擅自往那个方向改。
9. 用户发“截图” → 去 `test_date/` 找**时间戳最新**的图片/文件看。
10. **改了 `package.json` 的 `contributes.configuration` 必须跑 `npm run gen:settings`**（compile 第一步 `check:settings` 会检查漂移）。

---

## 2. 代码结构（当前）

```
pub-type/               契约层（前后端共享；backend-msg.ts / backend-chat-msg/* 等）
scripts/
  f5.mjs                编译 8 步：check:settings → tsc 扩展 → esbuild 扩展 → html/css → tsc webview → esbuild webview
  f5/                   各编译子脚本（build-webview-ts.mjs 的 entryPoints 必须包含所有 html 对应 ts）
  dev-code-gen/settings-manage.ts   配置生成：gen / check（node 24 直接跑 TS）
  test/                 npm test：esbuild 打包 scripts/test/*.test.ts → dist/test + vscode-stub.ts
  pack.sh               npm run pack：compile → vsce package → codium 卸载旧版清账本 → --force 安装
src/
  main.ts               装配所有领域（见下）
  logger.ts / vscode.ts / vs-settings.ts（带热监听的配置单例）
  pi/
    client.ts           PiClient：唯一一层（spawn/握手/等待表/单事件流/reply/stop/reload/cwd/状态缓存）
    paths.ts            resolvePiCliPath / currentAgentDir（用户设置 piAgentDir > env > 默认）
    pi-env.ts           纯路径/环境逻辑（不 import vscode，可单测）
    settings.ts         settings.json 读写 / patchSettings / resolveSessionRoot / readPiDefaults
    settings-schema.ts  auth.ts  model-catalog.ts  model-limits.ts（电池分母）
    notify.ts           AI 完成提醒（off/vscode/system，system 用 notify-send）
    session-store.ts / session-scan.ts / session-files.ts
    waiter-table.ts / pipe-error.ts / start-err.ts / theme-loader.ts / version-check.ts
  bridge/
    format-backend.ts   toChatPatch：pi 事件 → ChatPatch/BackendMessage（单函数 switch + never 守卫）
    replay.ts           messagesToPatches：会话消息 → ChatPatch
    session-file.ts     readSessionFile（读会话 jsonl）
    tool-facts.ts       readToolResultMessage（工具结果字段唯一读取处）
    cmd-summary.ts      bash 主体命令提取（bash-parser；剥离 heredoc；失败 debug + 兜底；缓存）
    proposal.ts / patch-reverse.ts
  view/
    公共: panel-switch.ts（三面板互斥） gap-rules.ts（间距规则纯函数） style-config.ts
          html-loader.ts  virtual-docs.ts  proposal-comments.ts
    chat/   index(Chat 视图) host(ChatHost 路由 + isBusy) status(ChatStatus 模型/思考)
            state(ChatState 权威状态) editor-open.ts
    debug/  index rule
    interaction/ index host（含本地参数收集分流 pushMany/dropTask/resolved/setLocalReplyHandler）
    session/ index controller actions host transfer remove
    settings/ index actions host post utils extensions
    skills/ index actions host scan
    history/ index host（未接）
    command/ index(CommandPanel) host store controller(装配+rail/保存) icons params
    walkthrough/ index locate tour-player（未接）
webview-src/             前端（用户基本没动，我们按需修 bug/优化）
  TS/chat/               ansi.ts(ANSI→span) line-fold-plan.ts(折叠规则纯算) term-lines.ts(命令拆行)
                         tool-fold.ts(applyFold / applyBashFold) tool.ts thinking.ts segments.ts
                         markdown.ts topbar.ts(花费/out/cache/电池) model-picker.ts validate…
  TS/chat/tool-fold.ts   bash 工具块：命令行行 + 输出行 = 统一行序列，applyBashFold 只应用一次规则
  css/                   base / markdown / bubbles / tool / input / topbar / notices / cmdrail / proposal …
  settings.ts skills.ts cmd-config.ts …（独立面板的 html/css/ts，build 清单要包含）
docs/PORTING.md / HANDOFF.md / test_date/
```

### 关键数据流

```
pi 事件 → PiClient.onEvent(PiAllEvent)
  ├─ main: debug.log
  ├─ main: tool_execution_start(bash) → pushCmdSummaries → chat.post("cmdSummary")
  ├─ main: agent_settled(!aborted) → notifyAgentDone(配置 pi-bridge.notice.onAgentDone)
  ├─ main: response(get_state) → status.syncFromPi()
  ├─ status.onPiEvent(thinking_level_changed / entry_appended(model_change))
  ├─ interaction.handleEvent(extension_ui_request select/confirm/input/editor → 面板)
  └─ toChatPatch(event, post) → ChatState.apply / 直推 chat

前端消息 → Chat.onMessage → ChatHost.handle(FrontendMessage)
  prompt/steer/abort/compact、list*/set*、会话类、openSettings/openSkills/command*、uiResponse…

webview ready:
  Chat: post styleVars / cwd(compactHome) / modelLimits
  main.onReady: snapshot → if(!status.syncFromPi(true)) status.pushDefaults(true) → commands.push() → pushCmdSummaries(bashCallsOfBubbles)
```

---

## 3. 进度

### 已完成 ✅（0.0.17 + 未提交改动）

- ① 侧栏 chat：发消息(忙时 steer)/中断/压缩/斜杠补全/模型+思考/通知/重载/改 cwd/ready/主题/webviewLog
- ② 调试板：折叠规则修复(支持 type / type:path / type:path=value)+热重载；enabled=false 提示；showDebug 不启 pi
- ③ 交互面板：select/confirm/input/editor → pi.reply；本地答复分流（命令独立窗口参数收集用）
- ④ 会话面板：列表/新建/改名/切换/克隆分叉/删除/导出/导入/replay/applyPendingSession/pushTitle/标题修复/cwd 显示(~+中间省略)
  - **切会话时 AI 正在工作**：模态警告「切换会中断当前对话」；确认→abort + 等 agent_settled→切换；取消不动
  - 标题跟随界面显示的会话(renderedFile)不是 pi 旧缓存；`newSession`/`changeCwd` clearCurrent
- ⑤ 设置面板：全接线（openSettings/save/reload/addKey/removeKey；sessionDir 变化刷新会话根；style 热刷新）
- ⑥ 技能面板：全接线（openSkills / 7 个消息 / closeAfterAction / 配置变化重扫 / showSkills）
- ⑦ 自由按钮容器 + 配置页：railCommands 推送(ready/配置变化/增删改)、controller/icons/params、
  5 个消息、commandRun(无参/固定值/串行/独立窗口)、icon 物化与兜底、父约束二次校验
  - 最近修复：子命令编辑/新建时**不再显示「收纳器」选项**、`edit(id)` 带 parent（修保存变新增顶层 bug）；
    固定值字段**不收集 label**（前端隐藏+校验跳过+保存清空；后端 normalizeField 也清）
- ⑧ 已做部分：
  - bash 工具块：`toolEnd.args = { args }` 形状修复；命令行 cwd 提示符 + 多行命令按行拆；
    ANSI 渲染(ansi.ts)；统一行序列折叠(applyBashFold，头 head/尾 tail 只应用一次)；输出前绿色 `>>>>>` 分隔行
  - 思考气泡：整块/整行可点折叠(enableBlockToggle)；内容 Markdown 渲染(流式/重放/封尾)；
    间距收紧；「已思考」行加横线；.bubble pre-wrap 不再继承进 .md（修列表嵌套间距过大）
  - 电池：pub-type 增加 modelLimits；model-limits 读 models.json+models-store.json；ready/reload/cwd 重推；
    前端接回 modelLimits；totalTokens 兜底；**modelInfo 在 webview 重建时 force 重发**（修“模型/思考不见了”）
  - cmdSummary：实时/重放/快照重建三路；解析前剥 heredoc；失败落 debug+兜底；结果缓存
- 配置体系（0.0.17）：描述全部精简(70→当前 65 项? 实际以 package.json 为准)、代码生成脚本 + drift 检查；
  `piAgentDir` 真正接入（currentAgentDir + 子进程 env）；新增 toolFontSize/inputFontSize/inputPadding；
  8 个 gap 合并为 `pi-bridge.style.gapRules`（`A>B:px`，对象 user/text/thinking/tool/compaction/*）
- 系统通知：`pi-bridge.notice.onAgentDone` = off/vscode/system（默认 system）；`pi/notify.ts`；
  agent_settled 且 !aborted 时触发
- 压缩上下文（B22/B46）审计修复：
  - `entry_appended(compaction)` 落盘 → `SessionController.rebuildAfterCompaction()`：reset + 从文件重放（摘要气泡 + 保留段）+ 清通知 + 推 snapshot（旧代码缺失导致压缩后界面与 pi 上下文脱节）
  - `readSessionFile` 按 parentId 活跃路径重建（不再线性混入被丢弃分支）；压缩边界用全量条目 id 定位（修 `firstKeptEntryId` 指向 model_change 等元数据条目时定位失败）；raw 模式无压缩不再误标 compacted；指针失效仍安全回落全量显示
  - 真实带分支 + 两次压缩的会话文件对照 pi `buildContextEntries` 口径一致（267 条）
- Runtime 分层框架（`src/runtime/` + `docs/ARCHITECTURE.md`）：
  - `AgentRuntime` 唯一事实源 `RuntimeFacts`（agent / compaction / transport）+ 事件驱动等待
  - `policy.ts` 动作×相位策略表；7 个破坏性动作统一走 `runtime.guard`（confirm → abort 等空闲 → run）
  - 删除 `ChatHost.busy` / `isAgentBusy` 回调 / 50ms 轮询；`abort` 同时取消回复与压缩
  - 前端：发送按钮忙碌 = agentBusy || compactionBusy；压缩转圈/忙碌仅由事件驱动
- 自定义消息渲染（pi 扩展 sendMessage → custom_message / role=custom）：
  - 新增气泡类型 `custom`（`customBubble` patch + custom-bubble.ts；display=false 过滤）
  - 实时：`message_start(role=custom)` + `entry_appended(entry.type=custom_message)` 两条路（2s 去重）
  - 重放：`readSessionFile` 读 `custom_message`，参与活跃路径/压缩边界；gapRules 支持 custom
- 冷启动会话时态修复（避免空会话启动注入污染预览界面）：
  - `PiClient` 支持 `--session <path>` 冷启动参数（applyPendingSession 在 pi 未启动时直接挂 bootSession）
  - `listCommands` / `setModel` / `setThinkingLevel` / `listThinkingLevels` / `rename` / `branch` 先 applyPendingSession
  - `newSession`：pi 未启动时不再发 RPC（保持懒启动）；已启动时 reset 后从 pi 上下文重放（保留 session_start 注入）
  - 完整历史面板取消 → 开关 `pi-bridge.sessions.showFullHistory`（默认 false）：
  - 开：raw 重放完整历史（旧消息 compacted 标记 → 紫色背景 + 左侧色条 + 分界提示）；关：只渲染压缩后上下文
  - 配置变化热重画 `SessionController.reloadRenderedHistory()`；压缩落盘重建也遵守开关
  - 删除 `showFullHistory` 面板接线/菜单/文件、`historyCollapsed` 配置；`compactedBg/compactedSplitBg` 改属完整历史模式
- 测试：130 个用例全绿（node:test + esbuild + vscode-stub）

### 未完成 ⬜

- ⑧ 剩余：
  - `openInEditor` / `openCompaction`（`view/chat/editor-open.ts` + `virtual-docs.ts` + `patch-reverse.ts` 未接）
  - walkthrough / tour-player 接线（`view/walkthrough/*`，index 610 行待拆）
  - `pi-bridge:` 内部请求（vs_symbols / vs_hover …，旧 main 有，交互面板 + in-pi 配合）
- ⑨ 提案 / in-pi（第一版单提案已接通；剧本/多帧/快照仍未做）：
  - 打包 `dist/in-pi/index.mjs` + 启动参数 `-e` 挂载
  - 提案数据来自 `entry_appended(entry.type === "custom")`：`customType` = `vs-proposal` / `vs-answer` / `vs-tour`（以及文件里的 type=custom / context_edit 结构）
  - 需对齐：提案在聊天里如何呈现（气泡/卡片）、VS Code Comments API 编辑器内 diff/评论、接受/拒绝/回答后如何回传 pi（`pi-bridge:` 内部 extension_ui_request 桥：vs_symbols/vs_hover 等）、`proposal.autoReveal` / `revealNext` 语义、自动继续 `autoContinue`
  - 旧仓参考：`/home/liuqingxue/Projects/pi-bridge-vs/src/in-pi/index.ts`、`view/proposal-comments.ts`（546行）、`main.ts` 的 `onOurEntry` / `handleInternalRequest` / `maybeAutoContinue` / `settlePending`
- 大文件待拆：`view/walkthrough/index.ts` 610、`view/proposal-comments.ts` 546、`in-pi/index.ts` 456
- 旧仓有、新仓未接的小项可对照旧 `src/main.ts` 搜索

### 最近未提交改动（相对 0.0.17）

- 命令配置页：子命令无「收纳器」选项 + `edit` 带 parent + 保存回 children；固定值不收集 label
- `ChatStatus` force 重发 modelInfo（webview 重建不再丢模型/思考按钮）+ chat-status 测试
- 切会话时 AI 工作中：警告→abort→等空闲→切（session actions/controller + chatHost.isBusy）+ 测试
- 系统通知 `pi-bridge.notice.onAgentDone` + `pi/notify.ts` + 测试（package.json 已 gen:settings）
- 压缩审计修复：`rebuildAfterCompaction` + `session-file.ts` 活跃路径/边界修正 + 测试
- Runtime 框架：`src/runtime/{policy,agent-runtime}.ts` + guard 接线（main/host/actions/controller）+ 前端忙碌态 + runtime 测试

---

## 4. 常用命令 / 验证

- `npm run compile` — 全量 8 步（第一步 `check:settings`），必须全绿
- `npm run gen:settings` — 改 package.json 配置后必须跑（生成 `pub-type/vs-settings-type.d.ts` + `src/types/vs-settings.ts`）
- `npm test` / `node scripts/test/run.mjs [过滤]` — 单测（vscode 被 alias 到 `scripts/test/vscode-stub.ts`；
  用 `setConfig("pi-bridge","键",值)` + `vsSettings.refresh()`；`setWarningAnswer`/`setInputAnswer`/`setQuickPickAnswer`）
- `npm run pack` — 编译 + vsce package + codium 卸载旧版 + --force 安装（用户编辑器是 **codium**；
  装完要**完全退出重开**，不能只 reload）
- 调试数据/截图：`test_date/` 取时间戳最新；最近一次调试导出 `pi-debug-20261220-141130.json`
- 本地模型集成测试：`--no-session --no-extensions --no-tools --provider local-model --model local-model`（127.0.0.1:8080，不可达自动 skip）

## 4.6 提案（第一版：单提案，纯内存，不落盘）

- `src/in-pi/index.ts`：直接注册模型可见工具 `vs_propose`（完整参数 schema：file/startLine/endLine/newText/explanation；校验后 `appendEntry("vs-proposal", payload)`，不写文件不落盘；成功结果带 `terminate: true`，pi 落盘并渲染工具结果后直接结束本批次，不再请求下一轮，也不再需要 turn_end abort）
- `src/bridge/proposal.ts` 重写为纯逻辑：`ProposalPayload`（proposalId/file/startLine/endLine/oldText/newText/explanation/baseHash/at）、`makeProposalDraft`、`applyProposal`（哈希未变才允许替换行范围，保留 EOL/末尾换行）、`buildDiff`、`parseProposalPayload`
- `src/view/proposal-comments.ts` 重写：单提案内存态；新提案替换旧提案；VS Code Comments 线程挂真实文件行范围（diff + 接受/拒绝链接 + 讨论）；接受用 `WorkspaceEdit` 精确写入并保存（可撤销）；文件变化（哈希变了）标失效；删除旧 `.pi-proposals` 存档/批量面板/自动继续等逻辑
- 讨论：评论里发的问题走 `ChatHost.sendPrompt` 普通 prompt；回答就是普通 assistant 正文（正文自然显示且模型有上下文），main 在 `agent_settled && !aborted` 时把最后 assistant 正文回填到评论线程；中断时清掉等待
- 工具块渲染：`vs_propose` 按普通工具块显示调用参数/执行状态/返回结果（实时与历史重放都渲染；不再隐藏内部工具）
- 挂载：`PiClient` 支持 `extensionPath`，`buildPiBootArgs` 自动加 `-e dist/in-pi/index.mjs`；新增根 `tsconfig.in-pi.json`；f5 编译加 in-pi 类型检查与 esbuild 构建
- package.json 增加 proposalAccept/proposalReject/proposalReply 命令与 `comments/commentThread/context` 菜单
- 测试：新增 proposal/in-pi 纯逻辑与工具测试、工具块重放测试；142 全绿；proposal-e2e 脚本（本地模型真实 pi）通过

## 4.5 最近一轮（0.0.19 待提交）改动清单

- Runtime 分层框架：`src/runtime/{policy,agent-runtime}.ts`（RuntimeFacts 唯一事实源 + 动作×相位策略表 + guard 统一中断闸门；abort 同时取消回复与压缩；移除 ChatHost.busy / isAgentBusy / 50ms 轮询）；`docs/ARCHITECTURE.md`
- 会话/冷启动时态修复：PiClient 支持 `--session` 冷启动参数（applyPendingSession 在 pi 未启动时挂 bootSession）；`listCommands/setModel/setThinkingLevel/listThinkingLevels/rename/branch` 先 applyPendingSession；`newSession` pi 未启动不发 RPC、已启动重置后从 pi 上下文重放；`sessionInfo` 带 id 断链修复（完整历史恢复「你好」开头）；`retainContextWhenHidden: true` 让侧栏 webview 常驻后台
- 压缩：`entry_appended(compaction)` → `rebuildAfterCompaction()`；session-file 按 parentId 活跃路径；压缩边界按全量条目 id 定位（含元数据）；raw 无压缩不误标；switch/compact 等统一走闸门；前端压缩按钮事件驱动
- 自定义消息渲染：`custom` 气泡类型（`customBubble` patch + custom-bubble.ts）；实时 `message_start(role=custom)` + `entry_appended(custom_message)` 双路去重；`custom_message` 进会话文件重放/活跃路径/压缩边界；gapRules 加 `custom`
- 完整历史：删除完整历史面板及菜单/文件；开关 `pi-bridge.sessions.showFullHistory`（默认 false）；raw 重放旧消息 `compacted` 标注（紫色底/左书脊/分界线）；配置变化热重画；`compactedBg/compactedSplitBg` 复用于该模式
- 交互前端：自定义整页滚动条（`scrollbar.ts`：常显、点击轨道跳转、拖动、左边界高亮、不被 mask/输入区遮挡）；debug 板只在贴底时自动跟随；追/插话恢复 `inserting` 提示；会话切换 busy/压缩确认
- 设置面板：所有分组默认收起；新增「VS Code」顶层分组（**排在最后**）按 `contributes.configuration` 自动生成 16 个分类子分组；递归分组渲染复用 buildRow；支持 enum 下拉/字符串列表/JSON 文本（commands.buttons）；`getConfiguration("pi-bridge")` 分段读写；删除 pi schema 中重复的 6 个 pi-bridge.* 字段与自由按钮组；删除 historyCollapsed 配置
- 模型/思考显示跟随会话：`ChatStatus.showSessionLive(live, file)` 在 replay 读会话文件时用会话记录的模型/思考（缺省才回落 settings 默认）；`syncFromPi` 只认与当前展示会话匹配的 `get_state`（防止预览旧会话时被 pi 旧会话状态盖掉）；`clearCurrent` 清显示绑定；webview 重建优先重发当前状态而非默认值；设置面板「默认模型」仅用于新会话
- 完整历史：raw 模式跳过 `compaction` 条目，不再渲染压缩摘要块（旧消息仅标 `compacted` 区段）
- 历史加载性能：`ChatState.applySilent` 重放时不广播 patch（避免 patch 流 + snapshot 双渲染）；`webview-src/TS/chat/snapshot-render.ts` 长快照（>40 气泡）先渲染尾部 16 条并滚到底，再按 40 条一批向头部前插（每批让出绘制；用户未上翻时持续钉底，上翻则保持视野）；快照轮次防旧任务收尾；replay 默认滚到底
- 并行工具渲染修复：`toolArgs`/`toolEnd` patch 补 `callId`（format-backend 按 `contentIndex→toolCallId` 映射；前端按 callId 找回气泡；修多工具同轮切换时 bash 参数停在原始 JSON 的 bug）
- 输入/流式卡顿优化：`refreshForkButtons` 只在出现新 user 气泡时跑（不再每个 delta 全量扫 DOM）；`scrollToBottom` rAF 合并；`autoGrow` rAF 合并 + `syncPadding` 缓存（同高度输入不写 padding/CSS 变量）；slash-menu 关闭态不再每次输入 rAF syncPadding；markdown 流式尾块 rAF 合并 + 闭合块新增/变化才调度高亮/mermaid（调度也 rAF 合并）；自定义滚动条同步缓存
- 新项目 `/home/liuqingxue/Projects/pi-tool-search`（重写）：不接触工具启闭；只读 tool_search + prepareLoadout 短描述；优先原生 promptSnippet，回退首句，默认 shortMaxChars=20；本地模型 e2e 通过
- 测试：143 个用例全绿（node:test + esbuild + vscode-stub）；已 compile + pack

## 5. 用户偏好（协作）

- 中文；讨论框架/第一性原理优先；该反驳就反驳，给出理由与多级方案
- 每块里程碑做完让他验收；有影响架构/行为的取舍先问
- 讨厌：`as`、重复类型、`?` 滥用于内部字段、静默失败、写死魔数、注释里长篇大论
- 喜欢：配置化/规则化（如 gapRules/toolFold）、等价默认值、复用现成逻辑而不是造轮子
- 发现 bug 现象会直接丢日志/截图（截图在 test_date/ 最新）让你自己查根因
- 提案功能是最后大块，**先跟他聊设计**再写
