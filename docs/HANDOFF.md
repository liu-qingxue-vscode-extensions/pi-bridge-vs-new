# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当**要做什么的清单**参考，不照抄结构）
> 详细功能清单见 `docs/PORTING.md`（✅已接 / ⬜未接 / ❌待设计）

---

## 1. 硬性约定（已被用户反复强调，别破坏）

1. **冷启动只能由用户动作触发**：发消息 / 敲斜杠 / 切模型 / 点重载 / 改 cwd / 打开会话面板点刷新……
   打开面板、webview ready、看快照、`replay`、打开调试板 **绝不能** 拉起 pi。
2. **状态只放事实**：`proc / ready / lastErr / state`；没有 timer/resolve 挂在状态上。
   启动握手用 single-flight promise（`PiClient.start()` 的 `ready`），不做队列。
3. **一个事实只有一个写入者**。
4. **事件只有一个出口**：`PiClient.onEvent(PiAllEvent)`（协议事件 + 本地事件 stderr/pi_exit/pi_stdout_raw/pi_spawn_error 一条流）。
5. **单函数 + switch 分派**（`toChatPatch` 的榜样）；switch 用 `never` 守卫穷尽性。
6. **类型规则**：
   - 内部状态 / 我们自己产生的消息字段：**必选**，空值用 `null`（不要 `?`）。
   - 只在**外部输入边界**（pi 事件字段、磁盘 JSON、webview 未知消息）才用 `?` / unknown + 运行时校验。
   - 类型从 `pub-type` 派生（`BackMsg<K>` / `Extract<...>`），不手写第二份。
   - 代码里 **不要 `as`**（构造测试假数据等极少数地方除外，集中注释）。
   - `pub-type` 全是 `.d.ts` → 转发必须 `export type * from "...js"`，否则 esbuild 找不到运行时模块。
7. 单文件尽量 < 400 行。注释简洁中文；长篇决策写文档（不是注释）。
8. **不要提交 Git**（用户自己提交）；可以把建议 commit message 给他。
9. 每完成一块：`npm run compile` 全绿 + `npm test` 全绿；**先补单测再往下**。
10. 新增/改类型系统、或偏离旧仓行为的设计，先跟用户讨论。
11. 用户看 `test_date/pi-debug-*.json`（调试板导出）时：**取目录里时间戳最新的那份**看。

---

## 2. 代码结构（本轮重构后）

```
pub-type/          契约层（前后端共享，纯类型 .d.ts；backend-msg.ts/frontend-msg.ts 是 .ts 但只有类型）
src/
  main.ts          装配: Chat + ChatHost + ChatState + ChatStatus + InteractionHost + SessionController + DebugPanel + PiClient
  logger.ts / vscode.ts / vs-settings.ts（带热加载的配置单例，监听存 watchs）
  pi/              与 pi 打交道的所有东西
    client.ts            PiClient（唯一一层: spawn/握手/等待表/事件流/reply/stop/reload/cwd/状态缓存）
    waiter-table.ts / pipe-error.ts / start-err.ts
    paths.ts（resolvePiCliPath 等）/ pi-env.ts（纯路径解析）/ pi-selfcheck.ts
    settings.ts（pi settings.json 读写 + readPiDefaults）/ settings-schema.ts / auth.ts
    session-store.ts（SessionStore 类: 列表缓存/持久化）
    session-scan.ts（文件名解析 / 全文流式扫描 scanSessionFile / SessionInfo / shortIdOf）
    session-files.ts（deleteSessionFile / sessionDirForCwd / validateSessionFile）
    model-catalog.ts / model-limits.ts / theme-loader.ts / version-check.ts
  bridge/          format-backend.ts（toChatPatch 单函数 switch → BackendMessage/patch）
                   replay.ts（messagesToPatches: 历史消息 → ChatPatch）
                   session-file.ts（读会话 jsonl）/ tool-facts.ts / proposal.ts / patch-reverse.ts
  types/           back-type.ts / pi-type.ts / pi-type-gen.ts / pi-local.ts / vs-settings.ts
  utils/           paths(expandHome/compactHome) / fmt-err / format-stamp / ring-buffer / simple-schema
  in-pi/           pi 进程内扩展（提案/回答/剧本工具；尚未打包挂载）
  view/            ← 按面板分目录（公共的留在根）
    公共: html-loader.ts  style-config.ts  virtual-docs.ts  proposal-comments.ts
    chat/          index(Chat 视图) host(ChatHost 消息路由) status(ChatStatus 模型/思考)
                   state(ChatState) editor-open.ts cmd-summary.ts
    debug/         index(DebugPanel) rule(CollapseRule)
    interaction/   index(InteractionPanel) host(InteractionHost)
    session/       index(SessionPanel) controller(SessionController) actions(createSessionActions)
                   host(createSessionHost) transfer(导出/导入) remove(删除)
    settings/      index actions host post utils extensions
    skills/        index actions host scan
    history/       index host
    command/       index(配置页) host store
    walkthrough/   index(Walkthrough) locate(定位纯函数) tour-player
scripts/
  f5.mjs + f5/*     编译管线（tsc 检查 → esbuild 扩展 → html/css/kaTeX → webview ts 检查 → webview 打包）
  test/             npm test: run.mjs(esbuild 打包 + node --test) + vscode-stub.ts + 32 个用例
webview-src/        前端（用户基本没动，类型统一过）: 顶层 chat/debug/... .ts/.html/.css + TS/ + css/
docs/PORTING.md     迁移清单（✅/⬜/❌）
docs/HANDOFF.md     本文件
```

### 关键数据流

```
pi stdout/stderr/exit → PiClient.onEvent(PiAllEvent)
   ├─ DebugPanel.log(原始事件, 按 DebugMessage 形状推送)
   ├─ status.onPiEvent(thinking_level_changed / entry_appended(model_change))
   ├─ InteractionHost.handleEvent(extension_ui_request 的 select/confirm/input/editor → 面板; 返回 true 停止)
   └─ toChatPatch(event, post):
         patch → ChatState.apply → onChange → chat.post("patch", p) → 前端渲染
         其它(agentState/queueUpdate) → chat.post 直推

前端消息 → Chat 视图 → chat.onMessage → ChatHost.handle(FrontendMessage)
   prompt/steer/abort/compact（prompt、compact 前先 sessions.applyPendingSession()）
   listCommands / listModels / listThinkingLevels / setModel / setThinkingLevel
   newSession/renameSession/openSessions/cloneSession/forkSession → SessionController
   reloadPi / changeCwd / noticeRemove / noticeClearAll / uiResponse / interactionFocus
ready → Chat 推 styleVars+cwd → onReady: snapshot + status.syncFromPi() 或 pushDefaults()
```

---

## 3. 进度

**已完成 ✅**（详见 PORTING.md）
- 侧栏 chat 核心：发消息(忙时自动 steer)/中断/压缩/斜杠补全/模型+思考等级/通知/重载(reload 后切回原会话+重放)/改 cwd/ready/主题/webviewLog
- pi 事件 → 聊天渲染链（含 tool_result、tool_execution_*、retry、compaction、notify、stderr→通知）
- 调试板（折叠规则修复 + 热重载重放 + enabled=false 明确提示）
- 交互面板（extension_ui_request 4 种 → 编辑器面板 → pi.reply）
- 会话面板：SessionStore(SessionInfo/两级 IO)、列表/新建/改名/切换/克隆分叉/删除/导出/导入、
  `replay()`（读文件→ChatState；不启动 pi）、`applyPendingSession()`、`pushTitle()`、`reloadPi`、`changeCwd`
- 会话名读取修复：全文流式扫描（旧版只读尾巴 16KB 读不到长会话名字）+ 最新 session_info 语义(含清空)
- 状态：PiClient 缓存 get_state 回执(`getStateSnapshot()`)，ChatStatus 读缓存+事件增量（不再二次探测）
- 测试设施 + 32 用例（含本地模型端到端）

**未完成 ⬜**
- ⑤ 设置面板：`view/settings/*` 已迁移未接线；`openSettings/reloadSettings/saveSettings/addApiKey/removeAuth`；用到 `pi/auth.ts`、`settings-schema.ts`
- ⑥ 技能面板：`view/skills/*`；`openSkills`；`skillInsert/skillAsCommand/...` 面板私有通道
- ⑦ 自由按钮容器 + 命令配置页：`railCommands` 推送(`view/command/store.ts` readCommands + icon data URI)、
  `view/command/index.ts`(CommandPanel) + `host.ts`、`commandRun` 串行收集参数（旧 main 的 localTasks 逻辑）
- ⑧ 完整历史面板(`view/history/*` + `showFullHistory` 目前是提示占位)、
  `openInEditor`/`openCompaction`（`view/chat/editor-open.ts` + `virtual-docs.ts` + `patch-reverse.ts`）、
  `walkthrough/`(index 610 行待拆) 接线
- 小项：`cmdSummary`（bash 摘要，`view/chat/cmd-summary.ts` 未接）、`pi-bridge:` 内部请求(vs_symbols/vs_hover…)、
  `entry_appended(compaction)` 触发重放、`extension_ui_request` 的 setStatus 等
- ⑨ 提案：`in-pi/index.ts` 打包 `dist/in-pi/index.mjs` + 启动参数挂载、`view/proposal-comments.ts`、
  `proposalAction` 等；**提案功能本身待与用户设计**（用户说设计定稿后再写）
- 大文件待拆：`view/walkthrough/index.ts` 610、`view/proposal-comments.ts` 546、`in-pi/index.ts` 456

---

## 4. 常用命令 / 验证

- `npm run compile` — 全量（7 步，必须全绿）
- `npm test` / `node scripts/test/run.mjs [文件名过滤]` — 单测（node:test；esbuild 打包到 dist/test；
  `vscode` 在测试里被 alias 到 `scripts/test/vscode-stub.ts`，用 `setConfig("pi-bridge","键",值)` + `vsSettings.refresh()` 注入配置）
- 本地模型集成测试：`pi-client.local.test.ts`（`--no-session --no-extensions --no-tools --provider local-model --model local-model`；
  本地模型 = `local-model/local-model`，本机 `127.0.0.1:8080`；不可达自动 skip）
- 调试数据：`test_date/pi-debug-<时间戳>.json`（取最新的）
- 用户的 VSCodium 设置：`~/.config/VSCodium/User/settings.json`（之前 `pi-bridge.debug.enabled` 被设成了 false 导致调试板空）

## 5. 用户偏好（协作）

- 用中文；讨论框架/设计优先于赶功能；**该反驳就反驳**（不要盲从），按"框架优雅性"做判断并说理由
- 每块里程碑做完给他验收（F5 或点按钮）；每块先补测试
- 类型系统改动要跟他对齐；他讨厌 `as`、重复定义、可选字段滥用、静默失败
- 喜欢 `switch` 穷尽性 > 表驱动；喜欢单文件小而清晰
- 旧仓代码可以复制过来先跑通再重构，但**不要丢进度、不要屎山**
- 提案（proposal/评论/vs_write）是最后的标志性里程碑，设计要先聊
