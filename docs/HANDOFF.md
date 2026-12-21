# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当“要做哪些事”的参考，不照抄结构）
> 功能清单: `docs/PORTING.md`；架构: `docs/ARCHITECTURE.md`
> 当前提交: `b75681b 0.0.21: 单提案流程 + 并行工具渲染修复 + 输入/流式性能优化`（已 compile + 143 单测 + pack）
> 用户编辑器是 **codium**；装完必须**完全退出重开**，不能只 reload
> 外部新项目: `/home/liuqingxue/Projects/pi-tool-search`（重写版，已软链到 `~/.pi/agent/extensions/pi-tool-search`）

---

## 1. 硬性约定（用户反复强调，别破坏）

1. **冷启动只能由用户动作触发**：发消息 / 敲斜杠 / 切模型 / 点重载 / 改 cwd / 切会话（用户动作）……
   打开面板、webview ready、看快照、`replay`、打开调试板 **绝不能** 拉起 pi。
2. **pi 事件唯一出口** `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 必须是 `pi.onEvent` 第一行；原始事件流不能被消费/去重影响（去重只在投影/消费层）。
3. **类型契约**：`pub-type` 是唯一真相；内部字段必填（空用 `null`）；仅外部输入用 `?`/`unknown` + 运行时校验；禁止 `as`（测试少数例外），`pub-type` 转发用 `export type * from`。
4. **破坏性动作统一走 `AgentRuntime.guard()`**；**只读动作永不经过闸门**；事实只有一个写入者。
5. **冷启动/切换动作前先 `applyPendingSession()`**（所有可能惰启动 pi 的入口）。
6. 单文件尽量 <400 行；注释简洁中文；原则/框架/长篇决策写文档，不写注释里。
7. 不提交 Git（只给提交建议）；每块 `npm run compile`（含 settings 校验）+ `npm test` 全绿 → `npm run pack` 给用户验收。
8. 改 `package.json` contributes.configuration 后必须 `npm run gen:settings`（`check:settings` 会拦）。
9. 用户语音交流有歧义/指令模糊时**立刻停下来问**，不要自己转圈猜；有取舍/架构决策先交互再写。
10. **提案规则**：只做单提案、纯内存**不落盘**；新提案销毁旧提案；不注入结算上下文；`vs_call` 包装层已删除，模型直接调用 `vs_propose`；工具调用块/结果块必须正常渲染（不要隐藏）；接受由扩展 `WorkspaceEdit` 精确写入，不让模型重做；讨论=普通 prompt，回答是普通 assistant 正文并回填评论线程；`terminate:true` 是 pi 原生字段，工具成功后精确结束本批次，不用 `turn_end abort`。
11. 剧本（walkthrough）以后单独做；用户提出用**快照文件**（VS Code 虚拟文档打开不可变快照）消除锚点失效；提案不放快照；剧本/提案都不需要多提案/批量面板。

---

## 2. 代码结构（当前）

```
pub-type/                契约层（backend-chat-msg/… backend-proposal 等）
src/
  main.ts                装配：pi 客户端/runtime/chat/status/state/sessions/settings/skills/commands/proposal/debug
  runtime/               policy.ts + agent-runtime.ts（RuntimeFacts 唯一事实源 + 动作×相位策略表 + guard 统一中断闸门）
  pi/                    client.ts（生命周期/握手/写 stdin/事件；冷启动 --session；自动 -e in-pi 扩展）
                         paths.ts pi-env.ts settings.ts model-catalog.ts model-limits.ts notify.ts session-store.ts session-scan.ts …
  bridge/                format-backend.ts（pi事件→ChatPatch/BackendMessage）
                         replay.ts（历史消息→ChatPatch）
                         session-file.ts（读会话 jsonl：活跃路径 parentId / 压缩边界 / live 模型思考名字）
                         proposal.ts（单提案纯逻辑：hash/行范围校验/apply/diff/parse）
                         tool-facts.ts cmd-summary.ts patch-reverse.ts tool-facts…
  view/
    chat/                index(Chat Webview) host(ChatHost 路由) status(ChatStatus 模型/思考) state(ChatState 权威状态)
                         editor-open.ts/virtual-docs.ts（旧 B41 小项尚未接完）
    session/             index controller actions host transfer remove
    settings/            index host actions post utils extensions vscode-settings
                         （所有分组默认收起；VS Code 组在最后，自动读 package.json contributes.configuration 生成嵌套分组）
    skills/ command/ interaction/ debug/
    proposal-comments.ts（单提案内存态评论线程 + 接受/拒绝/讨论 + 文件变化判失效）
    panel-switch.ts style-config.ts gap-rules.ts
  in-pi/index.ts         跑在 pi 内部：直接注册 vs_propose 工具（校验+appendEntry vs-proposal；成功 result.terminate=true）
  types/                 pi-type-gen.ts（生成）/ pi-type.ts / back-type.ts / vs-settings.ts
  webview-src/           chat/settings/session/skills/cmd-config/debug/interaction 等页面
webview-src/TS/chat/
  apply.ts               host 消息分发 + 全量快照入口
  snapshot-render.ts     快照渲染：>40 气泡尾部优先（尾16/头每批40、持续钉底）
  markdown.ts            流式 MD（rAF 合并尾块；闭合块变化才调度高亮/mermaid；highlight/mermaid rAF 合并）
  bubbles.ts             scrollToBottom rAF 合并；气泡/动作区/分叉刀
  input.ts               autoGrow rAF 合并；syncPadding 缓存；输入区控制
  slash-menu.ts          斜杠补全（关闭态不再每次输入触发 syncPadding）
  scrollbar.ts           自定义滚动条（同步缓存）
  tool.ts                工具气泡渲染（bash 终端命令行/ANSI/折叠/diff/result）
  custom-bubble.ts / compact*.ts / thinking.ts / segments.ts / topbar.ts / model-picker.ts …
scripts/
  f5.mjs                 compile 流程（check:settings → src tsc → build-extension → in-pi tsc/esbuild → html/css → webview tsc/build）
  test/run.mjs           单测跑手（esbuild bundle tests → node --test；vscode alias 到 vscode-stub.ts）
  test/proposal-e2e.mjs              本地模型真实 pi：vs_propose 提交+terminate
  test/tool-cache-e2e.mjs            工具变更/prompt cache 实测（含 probe fixture）
  test/proposal.test.ts / proposal-inpi.test.ts / format-backend.test.ts …
```

### 关键数据流

```
pi 事件 → PiClient.onEvent(PiAllEvent)
  ├─ main: debug.log(event)                 ← 第一行，原始事件不改
  ├─ 自定义条目 entry_appended(custom: vs-proposal) → proposal.show(parseProposalPayload)
  ├─ agent_settled(!aborted) → proposal.answerPendingDiscussion(lastAssistantText)（讨论正文回填）
  ├─ status.onPiEvent / get_state response → ChatStatus（模型/思考）
  ├─ interaction.handleEvent（ui 请求）
  └─ toChatPatch(event) → ChatState.apply(patch) → postMessage("patch") → webview applyPatch
历史重放：SessionController.replay() 读 session-file → messagesToPatches → chatState.applySilent（不广播 patch）→ snapshot 全量 → snapshot-render
```

并行工具调用事件（RPC）：
`toolcall_start(c1) → delta1(c1) → toolcall_start(c2) → delta2(c2) → toolcall_end(c1) → toolcall_end(c2)`
`format-backend` 用 `contentIndex → toolCallId` map；`ChatPatch.toolArgs/toolEnd` 必须带 `callId`；前端按 `callId` `findTool()` 找自己的气泡。

讨论时序：
评论回复 → `ProposalComments.handleReply` → `ChatHost.sendPrompt(question)`（普通 prompt）→ assistant 普通正文在聊天显示 → main 在 `agent_settled && !aborted` 时取最后 assistant 正文回填评论线程；中断清 pending。

提案工具：
`vs_propose({file,startLine,endLine?,newText,explanation})` → `makeProposalDraft` 读盘算 `baseHash/oldText` → `appendEntry("vs-proposal", payload)` → result 带 `terminate:true`（pi 落盘并渲染工具结果后结束本批次，不再请求下一轮）。
接受：`applyProposal` 校验 hash 未变（LF 归一化 sha256），`WorkspaceEdit` 全文替换 + save（保留撤销）；文件变了显示失效。

---

## 3. 进度

### 已完成 ✅

- ①~⑦ 全部接通并测过：chat/发送/中断/压缩/斜杠/模型思考/通知/重载/cwd、会话面板、设置面板、技能面板、自由按钮容器（含配置页、收纳器、参数收集）。
- 最近完成的较大块（详见 `docs/PORTING.md` 与 git log）：
  - Runtime 分层框架（`runtime/policy.ts`、`agent-runtime.ts`；abort 同时取消回复/压缩；统一 guard；发送按钮忙碌态）
  - 会话冷启动时态（`--session` 冷启动；`applyPendingSession`；slash/model/thinking/rename/branch 先应用 pending；newSession 懒启动/回放）
  - 压缩重建（`entry_appended(compaction)` → `rebuildAfterCompaction`；session-file 活跃路径；边界含元数据 id；raw 标注）
  - 完整历史开关 `pi-bridge.sessions.showFullHistory`（raw 模式不渲染压缩摘要块，仅紫色 compacted 区段；配置热重画；删除旧完整历史面板）
  - 自定义消息 `custom` 气泡（实时+文件重放双路去重；custom_message 进活跃路径/压缩边界）
  - 模型/思考跟随会话（`ChatStatus.showSessionLive`；`syncFromPi` 防旧会话覆盖；webview 重建 repost 当前状态；默认模型只影响新会话）
  - 历史加载：`applySilent` 防双渲染；`snapshot-render.ts` 长快照尾先头后分批 + 底部锚定；replay 默认到底
  - 设置面板：全部分组默认收起；VS Code 顶层组放最后（嵌套 16 分类，读 package.json 自动生成）；enum/list/json 控件；`getConfiguration("pi-bridge")` 分段读写
  - 自定义滚动条（常显/点击跳转/拖动/左边界高亮/不被遮挡）；debug 板贴底才跟随；`inserting` 待插话恢复
  - 并行工具渲染修复：`toolArgs/toolEnd` 带 `callId`（修同轮多工具时 bash 参数停留原始 JSON）
  - 输入/流式性能优化：fok 按钮只在新 user 气泡时扫 DOM；scrollToBottom rAF；autoGrow rAF + syncPadding 缓存；slash-menu 关闭态跳过；markdown 流式 rAF 合并 + 只闭合块变化调度 highlight/mermaid；scrollbar 缓存
  - 单提案全链路（in-pi + proposal-comments + 讨论 + terminate + 评论命令菜单）——细节见 §4
- 测试：143 单测全绿；`npm run test:e2e:proposal`（本地模型）通过；`npm run test:e2e:tool-cache` 已跑过并保存脚本。
- 新项目 `/home/liuqingxue/Projects/pi-tool-search` 已实现并本地 e2e 通过（见 §5）。

### 未完成 ⬜

- ⑧ 剩余小项：
  - `openInEditor` / `openCompaction`（`view/chat/editor-open.ts` + `virtual-docs.ts` + `patch-reverse.ts` 未接）
  - walkthrough / tour-player 接线（旧仓 `src/view/walkthrough.ts` 610 行、`tour-player.ts`）
  - `pi-bridge:` 内部请求（vs_symbols / vs_hover / vs_definition / vs_references，旧 main `handleInternalRequest` + 交互面板 + in-pi 配合）
  - 其它可对照旧仓 `src/main.ts` 的小项
- ⑨ 剧本 / 未来（用户暂放）：
  - 剧本思路：独立数据文件存快照（内容寻址），VS Code 用虚拟文档打开**当时的快照文件**，锚点行号绝对不变，不再做 window 失效匹配；提案不做快照不落盘
  - 多提案/批量面板/自动继续：用户明确不做；剧本以后单独讨论
- 大文件待拆（如再做）：`webview-src/TS/chat/tool.ts`、`apply.ts`、`cmdrail.ts`、`session/actions.ts`、旧 walkthrough/proposal 相关
- 待用户/后续决定：
  - `pi-bridge.debug.bufferSize` 目前 string（"500"/"max"）是否改 number
  - `compact` RPC 30s 超时是否单独加长
  - `pi-tool-search` 用户反馈“链接进去用整个派报错”未见真实堆栈（见 §5）
  - 用户设置里 `toolSearch.alwaysEnabled` 可自行加 `vs_propose`（新插件下只影响是否显示完整描述；默认短描述仍可直接调用）

---

## 4. 常用命令 / 验证 / 细节

- `npm run compile` — 10 步：check:settings → src tsc → build-extension → in-pi tsc → in-pi esbuild → sync-html → sync-katex → bundle-css → webview tsc → webview esbuild
- `npm test` / `node scripts/test/run.mjs [过滤]` — 143 单测；vscode alias `scripts/test/vscode-stub.ts`
- `npm run gen:settings` / `npm run check:settings` — 改 `package.json` contributes.configuration 后必须 gen
- `npm run pack` — compile + vsce package + codium 卸载/安装 `--force`（装完完全退出重开）
- `npm run test:e2e:proposal` — 本地模型真实 pi：vs_propose 提交/字段/terminate/文件未改
- `npm run test:e2e:tool-cache` — 本地模型 cacheRead 对比（stable/add/rewrite/真实 tool_search）
- 调试数据/截图：`test_date/` 取时间戳最新（最近截图 `20261221174032/42.png`：并行 bash 参数原始 JSON 的 bug，已修）
- 本地模型：`127.0.0.1:8080` provider `local-model` model `local-model`（pi models.json）

### 4.1 最近已修 bug 备忘

- 并行工具调用串气泡：`toolArgs/toolEnd` 加 `callId`；format-backend `contentIndex→id`；前端 `findTool(callId)`；replay `toolEnd` 带 callId；**不要再把工具块隐藏**。
- 模型乱跳：会话文件 `live` 状态（`showSessionLive`）作为预览事实；`syncFromPi` 只接受匹配当前展示会话的 `get_state`；webview ready 先 pi 状态→repost 当前→才默认值。
- 完整历史末尾压缩块：`rawMessages` 跳过 `compaction` 条目。
- 会话开头丢失：带 id 的 `session_info` 也进 parentId 链。
- terminate 暂停产生空 aborted assistant：`ChatState` 移除无内容 aborted 气泡；前端停止提示仍贴最后可见 AI 气泡（用户认为诚实反馈，保留）。
- 输入卡顿根因：输入每次触发 slash-menu close→rAF syncPadding、autoGrow 每次写 `#messages` padding 导致长 DOM 重排、流式每个 delta 全量 `refreshForkButtons` / scroll 强制布局 / highlight+mermaid 扫 DOM；均已按 §2 优化。

---

## 4.5 单提案实现细节（已完成）

- `src/in-pi/index.ts`：直接注册 `vs_propose`（`promptSnippet` 也有；参数 `file/startLine/endLine?/newText/explanation`）；校验 file 相对路径、读文件、`makeProposalDraft`；成功 `appendEntry("vs-proposal", payload)` 且 result `terminate:true`；错误不 terminate；无 `vs_call`、无 `turn_end abort`、无旧 `vs_write/vs_answer/vs_show`。
- `src/bridge/proposal.ts`：`PROPOSAL_ENTRY_CUSTOM_TYPE="vs-proposal"`、`PROPOSE_TOOL_NAME="vs_propose"`；`makeProposalDraft`（startLine 1-based、endLine 含端点、行越界/空 explanation 拒绝；oldText LF；baseHash=sha256(LF)）；`applyProposal`（hash 必须未变、保留 EOL/末尾换行、空 newText=删除）；`buildDiff`；`parseProposalPayload` 运行时校验。
- `src/view/proposal-comments.ts`：内存单提案；`show` 新提案替换旧提案/打开文件/挂 Comments 线程（diff + 接受/拒绝 command link + 讨论回复）；`accept` applyProposal→WorkspaceEdit 全文替换→save；`reject`；`handleReply` 存 question 并调 `onDiscuss(text)`；`answerPendingDiscussion` 回填最后 assistant 正文；`abortPendingDiscussion`；文件变更 200ms revalidate 标 invalid；无 `.pi-proposals` 存档/批量面板/autoContinue。
- `main.ts`：`entry_appended(custom: vs-proposal)` → `show`；`agent_start` 清 `lastAssistantText`；`message_end(assistant)` 收集正文；`agent_settled` !aborted 回填讨论；注册 `pi-bridge.proposalAccept/proposalReject/proposalReply`（package.json commands + `comments/commentThread/context` menu）。
- `PiClient`：构造 `{ extensionPath }`；`buildPiBootArgs(extra,bootSession,extensionPath)` 自动加 `-e dist/in-pi/index.mjs`；文件不存在跳过并 warning。
- 编译：根 `tsconfig.in-pi.json`；f5 加 in-pi check+build。
- 测试：`proposal.test.ts`、`proposal-inpi.test.ts`、`format-backend` 并行工具测试、`replay` 工具块测试、`proposal-e2e.mjs`。

---

## 5. `pi-tool-search`（外部新项目）

路径：`/home/liuqingxue/Projects/pi-tool-search`（非 git 仓库；用户说可能之后自己 init/提交）
用户当前环境：已删 npm 旧包；`~/.pi/agent/extensions/pi-tool-search -> /home/liuqingxue/Projects/pi-tool-search` 软链；真实 settings 的 `packages` 已无 `npm:pi-tool-search`；`defaultTools: ["+tool_search"]`；`extensions: ["-builtin:mcp"]`；`toolSearch: { alwaysEnabled: ["md_inspect","ask_user_question","md_edit","sudo_run"], showToolSearchFooterStatus: true }`。

实现：
- **不碰工具启闭**（不调用 `pi.setActiveTools`；只在 before_agent_start 为同步 promptSnippet 刷新 loadout 时调用 `pi.setActiveTools(pi.getActiveTools())` 这一处，若再排查异常可优先怀疑/移除）
- `prepareLoadout(loadout)` 只返回 `{ descriptions }`：核心 `read/write/edit/bash/grep/find` + `toolSearch.alwaysEnabled` 保留完整描述；其余工具改短描述；
- 原生 `promptSnippet` 优先（从 `before_agent_start` 的 `systemPromptOptions.toolSnippets` 捕获，因为 `ToolLoadout/getAllTools` 不暴露它）；缺失回退 description 首句；**都截断到 `shortMaxChars` 默认 20 字符**；
- 注册同名 `tool_search`（`exposure:"model-only"`, `defaultActive:true`）：只读查询，参数 `{names?: string[], query?: string, limit?: number}`，返回完整 description + parameters JSON Schema + guidelines；不启停工具，不改 active；支持同轮查完直接用工具；
- 配置 `toolSearch.alwaysEnabled / showToolSearchFooterStatus / shortMaxChars`；footer status `${full}/${total} full descriptions`；README 已写。
- 测试脚本：
  - `node scripts/e2e-local.mjs`：临时 agent（只加载本地包+`test/fixtures/desc-probe.mjs`）验证工具 active、原生 promptSnippet 生效（截断 20）、短描述/白名单、tool_search 返回完整描述/schema、probe_short 可直接调用——通过；
  - `node scripts/e2e-real-settings.mjs`：镜像用户真实设置/扩展（`PI_E2E_SKIP_PLUGIN=1` / `PI_E2E_SKIP_INPI=1` 可对比）——我们跑过：插件可加载（仅 builtin tool-search 替换 warning）、`pi -p` 正常回复“你好”；本地模型在全配置下可能很慢/超 45s（不带插件也一样），非插件错误。
- 已知/待办：
  - pi 会警告 `builtin:tool-search` 被我们的同名 tool_search 替换而没加载；要消掉警告可在用户 settings `extensions` 加 `"-builtin:tool-search"`（用户当前 only `-builtin:mcp`）。旧 npm 插件也是注册同名，属正常 replaceable 行为。
  - 用户反馈“链接进去整个派报错”未提供具体堆栈；我们按真实配置镜像测试（RPC / print）未复现崩溃。**下次先要用户给错误原文/截图/发生时机**；若报错文本就是上述 builtin 替换 warning，则加 `-builtin:tool-search`；若真是异常再看 `extension_error`。
  - 用户说 `vs_propose` 可自己加进 `toolSearch.alwaysEnabled`（否则只显示 20 字短描述，但工具仍可直接调用）。
- cache 实测结论（`pi-bridge-vs-new/scripts/test/tool-cache-e2e.mjs`）：本地模型（openai-completions 无 mid-convo tools 支持）任何工具表变化（纯新增/改描述）都 `cacheRead=0` 一次，下一轮恢复；支持增量工具的 provider 上纯新增可保留缓存，同名改描述（如 pi-tool-search 重写自己 desc）属 non-additive 会断一次。`pi-tool-search` 新版不再中途启停/改描述。

---

## 6. 用户偏好（协作）

- 中文；喜欢框架/第一性原理/分层讲解，愿意深入数学与底层；有取舍/架构选择先交互让他拍板。
- 里程碑要主动汇报进展，别闷头查；发现反常 bug 可直接丢截图/日志（`test_date/` 最新）。
- 讨厌：`as`、重复类型、`?` 滥用于内部字段、静默失败、写死魔数、注释长篇大论、一次性大段 heredoc 测试（测试要写成**项目里可复用脚本**）。
- 喜欢：配置化/规则化、等价默认值、复用现成能力（先查 pi 原生 API/内置 `terminate`、`prepareLoadout`、`executeTool`、`promptSnippet`，别重复造轮子；这次 `vs_call` 包装就是教训）。
- 提案/剧本：提案单件快速、不落盘、无注入；剧本以后用快照（虚拟文档）解决锚点；多提案不做。
- 让用户验收通常 `npm run pack` 后让用户完全退出重开 codium。

---

## 7. 最近环境/文件备忘

- 工作目录：`/home/liuqingxue/Projects/pi-bridge-vs-new`；旧仓 `/home/liuqingxue/Projects/pi-bridge-vs`
- 用户 codium 设置（`~/.config/VSCodium/User/settings.json`）：`pi-bridge.notice.onAgentDone: "vscode"`、`sessions.scope:"current"`、`sessions.showFullHistory:true`、`style.inputWidth:80`、`inputMinRows:3`、`centerColumn:true`、`toolCollapsed:true`、`toolFold:[bash:1:3, edit:1:3, read:1:3, write:2:3, "*":2:1]`、`debug.bufferSize:"3000"`、`inputBottomGap:50`、`debug.collapse` 含 message_update/tool_execution_update/entry_appended:entry.type=custom/stderr/extension_ui_request:method=notify/agent_settled/message_start|custom/message_end|custom/response prompt,get_commands
- pi：全局 1.10.0；项目 node_modules pi 1.7.0；`~/.pi/agent/settings.json` 见 §5；
- 真实会话文件（含压缩/中间带 id session_info）：
  `/home/liuqingxue/.pi/agent/sessions/--home-liuqingxue-Projects-pi-bridge-vs-new--/2026-12-20T05-15-33-142Z_01a291e0-6995-7671-a59a-4f1da537a3bf.jsonl`
- 已知测试/调试脚本入口：
  - `node scripts/test/run.mjs` / `npm test`
  - `node scripts/test/proposal-e2e.mjs`
  - `node scripts/test/tool-cache-e2e.mjs`
  - `cd /home/liuqingxue/Projects/pi-tool-search && node scripts/e2e-local.mjs` / `node scripts/e2e-real-settings.mjs`
