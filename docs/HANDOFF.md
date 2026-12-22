# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当“要做哪些事”的参考，不照抄结构）
> 功能清单: `docs/PORTING.md`；架构: `docs/ARCHITECTURE.md`
> 当前提交: `c267c19 0.0.23: 提案决定注入上下文 + vs_pause 包装暂停 + 提案评论线程交互调整`（150 单测 + pack）
> 前序提交: `0cffb38 0.0.22`（系统上下文透明化）、`b75681b 0.0.21`（单提案/并行工具/性能）
> 用户编辑器是 **codium**；装完必须**完全退出重开**，不能只 reload
> 外部插件: `/home/liuqingxue/Projects/pi-tool-search`（提交 `186dcb7 1.1.0`，已软链到 `~/.pi/agent/extensions/pi-tool-search`）

---

## 1. 硬性约定（用户反复强调，别破坏）

1. **冷启动只能由用户动作触发**（发消息/斜杠/切模型/重载/改 cwd/切会话）；打开面板、webview ready、看快照、replay、调试板绝不能拉起 pi。
2. **pi 事件唯一出口** `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 必须是 `pi.onEvent` 第一行；原始事件流只进不改（过滤只在投影/消费层）。
3. **类型契约**：`pub-type` 是唯一真相；内部字段必填（空用 `null`）；外部输入用 `?`/`unknown` + 运行时校验；禁止 `as`（测试少数例外）；`pub-type` 转发用 `export type * from`。
4. **破坏性动作统一走 `AgentRuntime.guard()`**；只读动作永不经过闸门；事实只有一个写入者。
5. **冷启动/切换动作前先 `applyPendingSession()`**（所有可能惰启动 pi 的入口）。
6. 单文件尽量 <400 行；注释简洁中文；长篇决策写文档不写注释；不提交 Git（只给提交词）。
7. 每块 `npm run compile` + `npm test` 全绿 → `npm run pack` 给用户验收；改 `package.json` contributes.configuration 后必须 `npm run gen:settings`。
8. 用户语音交流有歧义/指令模糊时立刻问；**用户说“先别动/先回答”时不要动手**；用户说“做不到就算了/能不能做先告诉我”时先给明确结论。
9. 查 VS Code 行为别 grep `/usr/share/vscodium/.../workbench.desktop.main.js`（21MB 单行 minified，会输出爆炸卡住前端）；要看就用 Python 切片小窗口读。
10. **提案规则**：单提案、纯内存不落盘；新提案替换旧；讨论走普通 prompt + assistant 正文回填；接受由扩展 `WorkspaceEdit` 精确写入；工具块正常渲染；**不再用 `vs_call`**。
11. **`terminate` 是 `execute` 返回值的原生可选字段**（`AgentToolResult.terminate?: boolean`），不需要在参数 schema 声明，但只有 execute 代码主动返回才有；模型不能直接传它。原生早停要求**同批所有工具结果都 terminate:true**。
12. **注释/UI 文案/变量命名中文**；codium/pi 内置界面约束（Comments API、proposed menus）先查源码再承诺。

---

## 2. 代码结构（当前）

```
pub-type/backend-chat-msg/
  patch.d.ts / tool-block.d.ts / index.d.ts / snapshot.d.ts
  system.d.ts            系统上下文数据契约（SystemContextData / SystemToolDecl）
src/
  main.ts                装配（pi/runtime/chat/status/state/sessions/settings/skills/commands/proposal/debug）
  runtime/               policy.ts + agent-runtime.ts（RuntimeFacts + 动作×相位策略表 + guard）
  pi/                    client.ts（生命周期/握手/RPC/事件；自动 -e in-pi）、paths/environment/settings/model/session/notify
  bridge/
    format-backend.ts    pi 事件 → ChatPatch（含 message_start role=system/custom/user/assistant/toolResult）
    replay.ts            历史消息 → ChatPatch（含 system/custom/compaction/工具）
    session-file.ts      读会话 jsonl（活跃路径/压缩边界/live 状态）
    system-context.ts    role=system 消息解析 → SystemContextData
    proposal.ts          单提案纯逻辑 + 决策协议（ProposalDecision / parse / format / 常量）
  view/
    chat/ host.ts        ChatHost（sendPrompt/sendProposalDecision 等）
         state.ts        ChatState 权威状态（含 systemBubble）
    proposal-comments.ts 提案评论线程（VS Code Comments API；接受/拒绝/讨论/触发 decision）
    settings/ skills/ command/ interaction/ debug/ session/
  in-pi/index.ts         跑在 pi 内部：
                           · vs_propose（普通提案工具，不 terminate）
                           · vs_pause（包装执行工具，成功后 terminate:true；失败不暂停；禁止包自己）
                           · input 拦截内部前缀 → pi.sendMessage(custom vs-proposal-decision, triggerTurn/false)
webview-src/TS/chat/
  apply.ts               宿主消息分发（含 systemBubble）
  system-bubble.ts       系统上下文气泡（默认折叠；展开看 sections/toolsAdded/toolsRemoved）
  custom-bubble.ts / snapshot-render.ts / markdown.ts / tool.ts / input.ts / scrollbar.ts / bubbles.ts …
scripts/
  f5.mjs                 10 步 compile（含 in-pi esbuild）
  test/run.mjs           node:test + esbuild + vscode-stub
  test/proposal.test.ts / proposal-inpi.test.ts / proposal-e2e.mjs / tool-cache-e2e.mjs …
```

### 关键数据流

```
pi 事件 → PiClient.onEvent(PiAllEvent)
  ├─ debug.log(event)                         ← 第一行
  ├─ entry_appended(custom vs-proposal) → proposal.show(parseProposalPayload)
  ├─ agent_settled(!aborted) → proposal.answerPendingDiscussion(lastAssistantText)
  ├─ message_start(role=system) → toChatPatch → systemBubble（sections/toolsAdded/toolsRemoved）
  ├─ message_start(role=custom) / entry_appended(custom_message) 双路去重 → customBubble
  ├─ message_start(role=user/assistant) → startBubble/append/endBubble
  └─ toolcall_delta/end：format-backend 用 contentIndex→callId，前端按 callId 找工具块
历史重放：session-file → replay.messagesToPatches（含系统消息）→ ChatState.applySilent → snapshot → snapshot-render
```

### 系统上下文透明化（0.0.22）

- `role=system` 消息常带：`sections`（初始 preamble/tools/rules/docs/addendum/skills/model/cwd；后续是 diff，值可为 null 表示移除）、`toolsAdded`（工具声明：name/description/parameters schema）、`toolsRemoved`（`{name}`）。
- `parseSystemContext` 统一解析，实时 `message_start` 与历史重放共用；系统气泡默认折叠，摘要头显示时间/章节数/工具增删，展开看章节 `<pre>` 和工具详情。
- 实测后续 system 消息会在工具集/规则变化时出现（当前会话文件里有 4 条 system 消息）；顶部初始、后续按时间位置渲染。
- 注意：system 气泡是透明化展示**事件里的 system 消息**；provider 请求工具声明过滤等由 pi/插件决定。

### 提案 + 决策注入 + `vs_pause`（0.0.23）

- `vs_propose`（in-pi）：普通工具，校验文件行范围/hash，`appendEntry("vs-proposal", payload)`，成功**不**返回 terminate；需要暂停时用 `vs_pause` 包装。
- `vs_pause`（in-pi）：参数 `{ tool: string, args?: object }`，`ctx.executeTool(target,args,{signal})` 嵌套调用；成功转发 content 并追加提示，返回 `terminate:true`；目标失败返回 isError 不 terminate；禁止包装自身；`reachesTools` 返回 [tool]；原生早停需同批全部 terminate，描述已提示本轮尽量只调它一次。
- 决策协议（`bridge/proposal.ts`）：
  - `PROPOSAL_DECISION_CUSTOM_TYPE = "vs-proposal-decision"`
  - `PROPOSAL_DECISION_INTERNAL_PREFIX = "pi-bridge-internal:proposal-decision "`
  - `ProposalDecision{proposalId, decision:"accepted"|"rejected", file, startLine, endLine, explanation, at}`
  - `ProposalDecisionRequest{decision, requestModel}`
  - `formatProposalDecision`：`[提案决策]\nID: p-xxx\n用户已接受/拒绝提案（file:range）。文件已按提案修改并保存/文件未修改。` **不带 explanation**（模型已知）
- 宿主：`ChatHost.sendProposalDecision(decision, requestModel)` → 仅 pi 已启动时发 RPC `prompt`（内部前缀 JSON）；in-pi `pi.on("input")` 拦截并 `return {action:"handled"}`（不产生 user 消息），调用 `pi.sendMessage({customType:"vs-proposal-decision", display:true, content, details:decision}, opts)`：
  - `requestModel=true` 且空闲：`{triggerTurn:true}`；
  - `requestModel=true` 且忙：`{triggerTurn:true, deliverAs:"followUp"}`；
  - `requestModel=false`：`{triggerTurn:false}`（空闲立即入上下文不请求；忙时本轮结束追加）。
- 配置 `pi-bridge.proposal.requestOnDecision`（boolean，默认 `true`，`pi-bridge:代码提案` 分组，已 gen settings；设置面板 VS Code 组自动显示）。**评论线程前端不再有开关**，只在设置面板/VS Code 设置改。
- 评论线程（`ProposalComments`）：
  - 正文只有说明/`file:line`/失效提示/diff；**不放按钮**（避免长 diff 滚动/截断按钮）。
  - 回复框 action 行（`comments/commentThread/context`）：`接受提案`、`拒绝提案`、`发送评论`（`pi-bridge.proposalReply` 标题改为“发送评论”）。注册顺序故意为 reply@1、reject@2、accept@3——VS Code CSS 对 `.form-actions .monaco-text-button` 是 `float:right`，会反转视觉顺序，所以视觉左→右是 accept、reject、reply（整排仍靠右）。
  - **已知限制**：稳定 Comments API 无法把这排按钮分开左/右对齐；`comments/comment/editorActions`（右侧容器）是 proposed menu，codium 忽略；标题栏 `comments/commentThread/title` 强制 `label:false, icon:true` 只能 16px 图标无法显示文字。用户已知并接受不再折腾（除非以后改自定义 webview 面板）。
  - `thread.contextValue = pi-bridge-proposal-ready | pi-bridge-proposal-invalid`；`thread.label = file:start-end`；context 命令收到 `CommentReply` 而非 `{id}`，main 处理器用 `commandProposalId(arg) ?? proposal.getCurrentProposalId()` 兜底。
  - 接受成功后 `emitDecision(p,"accepted")` → `onDecision` → chatHost 注入；拒绝同理；讨论 `handleReply` 仍普通 prompt + assistant 正文回填。

### `pi-tool-search` 1.1.0（外部插件，当前已启用）

- 目标：**上下文真实收缩**（不是前端折叠）。用户明确 `toolSearch.alwaysEnabled` 自己管理；当前 settings 包含 `md_inspect, ask_user_question, md_edit, sudo_run, vs_propose, vs_pause`。
- 实现：启动/每次 `before_agent_start` 调 `syncActiveTools()`，仅把白名单（`CORE_TOOLS=["read","write","edit","bash","grep","find"]` + alwaysEnabled + `tool_search` 自身）设为 active；其它工具只注册不 active → **RPC 事件/会话文件/调试板/系统气泡/模型请求的 toolsAdded 都只有白名单声明**（修复了早先用 `hiddenDeclarations` 只过滤 provider 请求导致事件里仍 39 个工具的问题）。
- 顶部 `<tools>` 短目录：`before_agent_start` 重写 `systemPromptOptions.sections.tools` 为所有已注册非 hidden 工具的 `- name: 一句短描述`（`shortMaxChars` 默认 80；短描述完整、长取原生 promptSnippet/首句截断），不套白名单。
- `rules`：只保留白名单工具 guidelines；`before_agent_start` 把非白名单 `toolGuidelines` 置空（即便工具后被解锁也不回灌 rules）。
- `tool_search(names|query|limit)`：只读查询全部已注册工具；query 匹配名字/描述/guidelines；返回完整 description+JSON Schema+Guidelines；不传参返回全量短目录；查到非白名单工具会加入 `revealed` 并 `syncActiveTools()` 解锁（下一次模型请求出现声明可调用）；`tool_search` 自身永远白名单、描述写清用途。
- 兼容 `my_pi_plugin` 等 `before_agent_start` 返回 `forceSystemPrompt` 的扩展：插件检测当前提示，patch `<tools>` 与 `<rules>` 后返回 `{systemPrompt}`，避免修改被旧强制提示覆盖。
- 实测真实配置镜像（含 plugins）：toolsAdded 12 个（6 core+4 always+vs_propose+tool_search；加 vs_pause 后 13）、rules ~2k、tools 目录全量短行、请求体约 22k（基线 ~45k）。`scripts/e2e-local.mjs` 通过（断言初始 toolsAdded 不含非白名单、短目录、rules 白名单、tool_search 返回详情并解锁可调用）。
- 注意：旧 npm `pi-tool-search` 已卸载；插件以 extensions 软链加载。

---

## 3. 进度

### 已完成 ✅

- ①~⑦：chat/发送/中断/压缩/斜杠/模型思考/通知/重载/cwd、会话面板、设置面板（全分组默认收起 + VS Code 嵌套组自动生成）、技能面板、自由按钮容器。
- Runtime 分层（RuntimeFacts + guard）；会话冷启动 `--session`/`applyPendingSession`；压缩重建；完整历史开关（raw 跳过 compression block）；自定义消息气泡；模型思考跟随会话；历史先尾后头 + 底部锚定；自定义滚动条；输入/流式性能优化；并行工具 `callId` 修复。
- 单提案（0.0.21）：`vs_propose`、`ProposalComments`（接受 WorkspaceEdit/失效/讨论）、`proposal-e2e`、tool-cache e2e。
- 0.0.22：系统上下文透明化（systemBubble + parser + 快照/重放 + tests）。
- 0.0.23：`vs_propose` 普通化、`vs_pause` 包装暂停、决策 custom message 注入 + `requestOnDecision` 配置、评论线程 UI 调整（按钮移回复框 action 行）。
- `pi-tool-search` 1.1.0：active 白名单 + tool_search 解锁 + 短目录 + rules 裁剪 + forceSystemPrompt 兼容。
- 测试：**150 单测全绿**；`proposal-e2e` 通过（vs_pause 包装后 assistant message_start=1）；真实 pi 诊断验证决策 `triggerTurn=false`（0 user/0 assistant）与 true（custom 触发 assistant）均正常。

### 未完成 ⬜

- ⑧ 剩余：`openInEditor`/`openCompaction`（editor-open/virtual-docs/patch-reverse 未接完）；walkthrough / tour-player（旧仓 index 610 行）；`pi-bridge:` 内部 extension_ui_request（vs_symbols/vs_hover 等）。
- ⑨ 剧本：以后用不可变快照文件 + VS Code 虚拟文档解决行锚点失效；多提案不做。
- 已知/待决定：
  - 提案评论线程按钮无法左/右分离（VS Code Comments API 限制，用户已接受现状；若将来换自定义 webview 面板可实现任意布局）。
  - 评论线程回复框 action 按钮（accept/reject）点击会触发 VS Code 硬编码 `hideReplyArea()`；accept/reject 结束线程所以无碍；“发送评论”同样走该行，点击后输入框收起/清空（VS Code 行为）。
  - `pi-bridge.debug.bufferSize` 目前 string 是否改 number；`compact` RPC 30s 超时是否加长。
  - 提案定制：多提案不做；`autoReveal`/`revealNext` 语义已保留旧配置但当前单提案未完全用上；`vs_propose` 不落盘/不存快照。

---

## 4. 常用命令 / 验证

- `npm run compile`（10 步：check:settings → src tsc → build-extension → in-pi tsc/esbuild → sync html/katex → css → webview tsc/esbuild）
- `npm test` / `node scripts/test/run.mjs [过滤]`（vscode alias `scripts/test/vscode-stub.ts`；`setConfig` + `vsSettings.refresh()`）
- `npm run gen:settings` / `npm run check:settings`
- `npm run pack`（compile + vsce + codium 卸载/安装 --force；装完完全退出重开）
- `npm run test:e2e:proposal`（真实 pi + 本地模型，用 vs_pause 包装 vs_propose；本地模型 127.0.0.1:8080 不可达自动 skip）
- `npm run test:e2e:tool-cache`
- 调试脚本（workspace，非仓库）：`/home/liuqingxue/workspace/diag-tool-search-prompts.mjs --with-plugin`（抓真实 provider 请求体/tools/RPC toolsAdded）、`diag-proposal-decision.mjs [--trigger]`（验证内部决策输入）。
- 调试截图/JSON：`test_date/` 最新（最近截图 `20261222221627.png`：提案按钮顺序正确但整排靠右；`20261222142503.png` 旧顺序）。**
- 本地模型 `127.0.0.1:8080` provider/model `local-model`。

### 最近已修 bug 备忘

- 并行工具调用串参数：`toolArgs/toolEnd` 带 `callId`；format-backend contentIndex→callId；前端 findTool(callId)；replay 同步。
- 模型/思考乱跳：`ChatStatus.showSessionLive` + `syncFromPi` 忽略不匹配当前展示会话的 get_state。
- 完整历史压缩块：`rawMessages` 跳过 compaction 条目。
- `pi-tool-search` toolsAdded 泄露：`hiddenDeclarations` 只过滤 provider 请求，事件/session 仍全量；改为 active 白名单门禁（session_start + before_agent_start syncActiveTools）+ tool_search 解锁。
- `my_pi_plugin` forceSystemPrompt 覆盖插件修改：插件在 before_agent_start 读取当前 systemPrompt，替换 `<tools>`/`<rules>` 后返回 `{systemPrompt}`。
- 提案 decision 内容重复 explanation：去掉；带 `ID:` 字段。
- 评论线程长 diff 挤掉按钮：正文按钮移除，操作放回复框 action 行。
- 评论线程按钮顺序错乱：VS Code `.form-actions .monaco-text-button{float:right}` 反转视觉顺序；注册顺序改为 reply@1/reject@2/accept@3 得视觉 accept→reject→reply（整排仍靠右，无法左对齐）。
- VS Code proposed menu `comments/comment/editorActions` 被 codium 忽略导致发送评论消失：已恢复回 `comments/commentThread/context`，不要再用 proposed menu。

---

## 5. 用户偏好（协作）

- 中文；喜欢框架/第一性原理/分层讲解；技术取舍先交互；讨厌复杂绕弯、讨厌别人没验证就假设可行、讨厌重复轮子。
- 里程碑要主动汇报进展；语音转文字，有歧义立刻问；用户说“先调查回复我”“先别动”时一定不要先改代码。
- 讨厌：`as`、重复类型、内部字段 `?` 滥用、静默失败、写死魔数、注释长篇大论、把可复用测试放 /tmp（放项目 scripts/test）、提交 Git。
- 喜欢：配置化/规则化、复用 pi 原生能力（先查类型/源码再承诺）、明确条件（原生 terminate、sendMessage triggerTurn、hiddenDeclarations 投影与 active 差别）。
- 验收：`npm run pack` 安装后让用户完全退出重开 codium。

---

## 6. 环境/文件备忘

- 工作目录: `/home/liuqingxue/Projects/pi-bridge-vs-new`；旧仓 `/home/liuqingxue/Projects/pi-bridge-vs`；pi 源码 `/home/liuqingxue/Public/pi-mono`；外部插件 `/home/liuqingxue/Projects/pi-tool-search`。
- codium 设置关键项：`pi-bridge.notice.onAgentDone:"vscode"`、`sessions.scope:"current"`、`sessions.showFullHistory:true`、`style.inputWidth:80`、`inputMinRows:3`、`centerColumn:true`、`toolCollapsed:true`、`toolFold:[bash:1:3, edit:1:3, read:1:3, write:2:3, "*":2:1]`、`debug.bufferSize:"3000"`、`inputBottomGap:50`、`debug.collapse` 等；`pi-bridge.proposal.requestOnDecision` 默认 true（如已改会存用户 settings）。
- 用户 pi 设置 `~/.pi/agent/settings.json`：`defaultTools:["+tool_search"]`、`extensions:["-builtin:mcp"]`、`toolSearch.alwaysEnabled:[md_inspect,ask_user_question,md_edit,sudo_run,vs_propose,vs_pause]`、`toolSearch.showToolSearchFooterStatus:true`、compaction disabled；`~/.pi/agent/extensions/pi-tool-search` 软链已存在（19:18）。
- pi 全局 1.10.0；项目依赖 pi 1.7.0；codium Comments UI 源码可在 `/usr/share/vscodium/resources/app/out/vs/workbench/workbench.desktop.main.{js,css}` 小窗口切片查（禁止整行输出）。
- 真实会话文件：`/home/liuqingxue/.pi/agent/sessions/--home-liuqingxue-Projects-pi-bridge-vs-new--/2026-12-20T05-15-33-142Z_01a291e0-6995-7671-a59a-4f1da537a3bf.jsonl`。
