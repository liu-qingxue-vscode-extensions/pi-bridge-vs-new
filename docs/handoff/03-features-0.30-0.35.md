# 0.0.30 ~ 0.0.35 特性与修复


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
  - 数据文件：已改为工作区本地 `<workspace>/.pi/pi-bridge-vs/tours/<tourId>.json`（见 `20-draft-repo.md`）；不再放项目内 `.pi-tours`，**不再创建隐藏 ref**。
  - 每帧独立绑定：`{ commit, file, line, endLine?, note, broken?, brokenReason? }`；整个 Tour 无全局 commit。
  - 创建（`vs_tour_create`）：AI 只给 `file/line/endLine?/note`，不传代码内容；要求工作区干净，按 HEAD 校验行号并给每帧绑定 HEAD commit。
  - 消费/播放：`src/bridge/tour/trace.ts` 用 `git diff --relative --no-color --no-ext-diff -U0 -M <commit> -- .` 对比旧 commit 与当前工作区：
    - 无改动覆盖目标行 → 按 hunk 位移算新行号；
    - 文件改名 → `-M` rename 探测新路径；
    - 目标行被改/删 → 先拿旧 commit 原始代码块在当前文件精确搜索（移动场景），找不到判 `broken`；
    - 工作区干净时 `refreshFrame` 回写新位置 + commit=当前 HEAD 并清 broken；工作区脏时只推导不落盘；
    - 播放器 `src/view/tour/player.ts` 打开**真实文件**、高亮范围、挂评论线程；坏帧自动跳过并警告；提前探测下一帧失效并提示；评论正文去掉了路径/提交提示行和作者名（author=""，controller 标签「剧本」）。
  - AI 工具 4 个：`vs_tour_list`（列表/outline/单帧完整 note）、`vs_tour_create`、`vs_tour_edit`（增量 ops：set_title / patch_step / replace_step / insert / append / delete / move；只改 note/标题/顺序/删除不需干净；改 file/line/endLine 或新增帧需干净并绑定 HEAD）、`vs_tour_delete`；`vs_tour_play` 已于 0.0.54 删除，改为 create/edit 的 `play` 参数。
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
