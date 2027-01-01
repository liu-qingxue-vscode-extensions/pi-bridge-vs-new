# 记忆记录（压缩前快照 · 0.0.69 + 待提交工具两列）

> 给下一次压缩/接手的“脑子”；项目细节按需翻 `docs/handoff/01..19`。

## 当前状态

- 仓库：`/home/liuqingxue/Projects/pi-bridge-vs-new`
- 最新提交：`68a2a04 0.0.69`（思考翻译按行滑动窗口 + 工具结果等翻译闸门）；前序 `d481fca 0.0.68`、`726b559 0.0.67`、`0ac05fd 0.0.66`
- 工作区：`webview-src/interaction.css`（tool picker 两列）+ 本次文档快照待提交
- 测试：**357 项全通过**
- 编辑器：**codium**；`npm run pack` 后必须**完全退出重开**，只 reload 不生效
- 提交约定：用户自己 commit；我给提交词，**提交词必须以版本号开头**；用户说不要提交词时不要主动给
- 每轮流程：`npm run compile` → `npm test` → `npm run pack`
- 改 `package.json` contributes.configuration 后必须 `npm run gen:settings`；改 in-pi 扩展后要让 pi 重启（⟳ 或完全退出 codium）加载新扩展

## 用户偏好 / 硬规则

- 全程中文；有疑惑立刻问；不确定的语义/边界先交流再动手
- 讲架构先给框架与从属关系，再动手；用户重视心智模型
- 不自作主张提交 Git；只给提交词
- 单文件尽量 < 400 行；注释简洁；长决策写 `docs/`，前端迭代注释要**转成测试**而不是搬走/删掉
- 禁 `as`（测试/协议边界极少数例外）；类型契约以 `pub-type` 为准；内部字段必填、空用 `null`
- pi 事件唯一出口 `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 是处理第一行
- 冷启动只能由用户动作触发（打开面板/replay/webview ready/看快照绝不拉起 pi）
- 破坏性动作走 `AgentRuntime.guard()`；只读不走闸门
- 命令输出要克制：禁止 `cat`/整文件/海量输出；用 head/tail/精确 grep/Python 切片
- 前端工具输出单行上限 120 字符（`MAX_TOOL_OUTPUT_LINE_CHARS`）
- 语音转写：「绘画」= 会话；互斥类型里的「插画」= 插话；「顿号」常指分号 `;`；「双按符号」= `&&`
- 价格就是人民币，统一 `¥`
- 翻新交互/页面优先维持已有架构约定，不要为短期效果打补丁

## 里程碑（0.0.66 → 0.0.69）

- **0.0.66**：聊天页交互层级重构
  - `#input-area` 固定 `z-index:20`，空会话页 `z-index:1` + `pointer-events:none`（仅 `.empty-inner` 可交互）+ `bottom: var(--pi-input-reserve)`
  - `#jump-bottom` 25、`#chat-scrollbar` 30、`#top-area` 40；点击输入框空白 padding 聚焦 textarea
  - 空会话页不再靠“刚好不重叠”保证输入区可点
- **0.0.67**：设置分类重组
  - 删除 `pi-bridge.interaction.autoClose`，交互面板答完固定按 `closeDelay` 延迟关闭
  - VS Code 原生把 Token 总结/交互面板/代码提案 合并为「其他」；设置面板「其他」下保留三子分类（后续再加 翻译）
  - `status.itemCount` 移入「输入区」；原状态栏→「状态」、下拉板:轮次→「轮次」
  - 设置面板新增「下拉板」父分类，按序嵌套 轮次/状态/通知，并上移到第一个子类原位置；其他/样式固定最底
  - 「面板:技能」改名「技能」
- **0.0.68**：思考过程翻译 + 思考块收起语义与封口边界
  - 配置：VS Code 独立「翻译」分类（`translate.enabled` / `endpoint` / `autoLatestThinking` / 后续 `waitBeforeTool`）；设置面板仍嵌套在「其他 → 翻译」下
  - 模拟接口 `scripts/mock/translate-server.mjs`：POST JSON `{text}` → `{text}`；返回与输入字符数等长的 `ABAB...`；延迟=字符数×`delayPerChar`（默认 10ms/字符，`--delay-per-char` / env `DELAY_PER_CHAR`）
  - 宿主代理 `src/bridge/translate.ts`：POST endpoint，无缓存不落盘；`ChatHost.translateText` 允许并发在途（滑动窗口由前端控制）
  - 前端 `webview-src/TS/chat/thinking/translate.ts`：
    - 手动右键：只允许已完整且展开的思考块；按换行拆行；**最多 2 行同时在途滑动窗口**，返回一行补一行，乱序按 lineIndex 落位
    - 自动：最新正在输出的思考块按换行增量入队，同一滑动窗口；思考结束把尾行也入队
    - 首次译文到达才挂临时行译文层（`think-lines-translated` / `.think-line`），原文 DOM 保留隐藏；逐行白色闪动
    - 翻译忙闲通过 `thinkingTranslationState` 上报；重复触发幂等忽略（有 inFlight/queue 时不打断）
    - 收起/关闭开关/重放/失败丢弃译文并还原原文；悬停展开收起同样丢弃
    - 头部状态位平时不占位，翻译在途时临时显示「翻译」+转圈
  - 悬停展开遇到右键菜单：capture 阶段把 hover-open 固定为手动 `data-open="true"`，避免鼠标移向菜单即收起
  - 思考块收起语义（`pi-bridge.style.thinkCollapsed` 默认改为 `false`）：
    - 打开会话/快照重放的历史思考块**一律收起**，不读配置
    - 活跃思考块创建展开；`thinking_end`/封口瞬间按配置判定一次新气泡是否收起；无长驻/订阅生命周期
  - 思考封口幂等兜底 `markThinkDone()`：thinking_end / 正文开始 / 工具开始 / startBubble / endBubble / 新 thinkStart 都会封未完成块；已封口直接忽略；计时清零；自动翻译尾行能 flush
- **0.0.69**：工具结果等思考翻译闸门
  - 配置 `pi-bridge.translate.waitBeforeTool`（默认 false）
  - **正确位置是 `tool_result` hook（工具执行完、结果送回模型前）**，不是 `tool_call`；不影响工具执行
  - `src/bridge/translate-gate.ts`：`WAIT_TRANSLATE_GATE_TITLE = "等待思考翻译"`、`gatedToolCallIds(content)`（assistant 消息中 thinking 之后的 toolCall id）、`shouldHoldToolResultForTranslation(enabled, busy)`
  - in-pi 扩展：监听 `message_end` 记录下一轮 gate ids；`tool_result` 中对匹配 id 共享一次 `ctx.ui.confirm(...)`（无超时）；确定继续，取消/关面板调用 `ctx.abort()` 停本轮流程
  - 宿主 `InteractionHost`：开关关闭或前端未处于翻译 busy → 自动回复 confirmed=true 放行（不弹面板/不通知）；开启了且 busy → 弹面板并记入 `waitTranslateGateIds`；前端上报 busy=false 时自动确认正在等待的闸门；手动点仍有效
- **待提交（0.0.70）**：`pi-tool-picker` 工具勾选列表改两列网格（`.tp-list` `grid-template-columns: repeat(2, minmax(0,1fr))`）

- **0.0.71**：剧本存储迁到 `~/.pi/agent/pi-bridge-vs/tours/...`（后续 0.0.72 又改为工作区本地）
- **0.0.72（第一阶段草稿仓库）**：
  - 工作区本地数据目录 `<workspace>/.pi/pi-bridge-vs/`：`tours/`、`drafts/repo.git/`、`meta.json`
  - `src/bridge/workspace-data.ts`：工作区数据路径 + 主仓库 `.git/info/exclude` 自动排除 `.pi/pi-bridge-vs/`（已 ignore 不重复、非 git 跳过、不改 .gitignore）
  - `src/bridge/draft/repo.ts`：独立 bare 草稿 git（`--git-dir` + `--work-tree=<workspace>`）；仅对 Git 仓库路径生效（非仓库路径不询问/不创建），初始化当前工作区快照（不复制主仓历史，`meta.mainHead` 记主仓 HEAD，空仓为 null）；尊重 `.gitignore`；草稿自身 exclude `/.pi/pi-bridge-vs/`；`captureDraftSnapshot` 在 tool_result 后 `add -A` + `diff --cached --quiet`，有变化才 commit（消息含 `Pi-Tool`/`Pi-Tool-Call`/`Pi-Tool-Error`）；按工作区串行队列
  - `src/view/draft-repo-service.ts`：聊天面板 ready/打开切换会话/新建会话自动检测并询问创建；拒绝记 `globalState` `pi-bridge.draftRepo.deniedWorkspaces`；pi 斜杠命令 `/create-draft-repo` 主动创建且幂等（移除 VS Code 命令）
  - `src/in-pi/index.ts`：`tool_result` hook 第一件事调用 capture（随后再做等翻译闸门）
  - 剧本改为工作区本地 `.pi/pi-bridge-vs/tours`，移除 `agentDir/projectKey` 参数；现有全局 tours 已迁入对应工作区
  - 测试 362 项全通过（新增 `scripts/test/draft-repo.test.ts`）
- **0.0.73（提案监控三工具 + 单提案改名）**：
  - 旧提案工具 `vs_propose` → `vs_propose_single`（单提案 label；旧数据 `vs-proposal` 兼容；测试/脚本/渲染示例同步）
  - 新增 `vs_proposal_start` / `vs_proposal_wrap` / `vs_proposal_end`：
    - start/end 写会话 custom entry `vs-proposal-take`（仅标记片段，不回退不审核）；start 前提为 Git 仓库，缺草稿仓库自动创建；非 Git 仓库直接报错
    - 监控模式顶层只允许 `vs_proposal_wrap` / `vs_proposal_end`；普通工具必须用 wrap 包装（嵌套放行，proposalDescription 经 parentToolCallId 写提交 `Pi-Proposal-Description`）
    - wrap 禁包 start/end/vs_pause/自身；end 可选 `pause?: boolean`（true 返回 terminate 停止本轮）
  - 面向零上下文 AI 重写描述：单提案 vs 提案监控认知框架、何时用、参数、限制、当前 end 边界；不暴露草稿仓库/命令/内部存储；wrap 规则补 args 必须结构化对象、匹配目标原生 schema（edit 用 path+edits）
  - 通用包装渲染器 `renderers/wrapper.ts`（vs_pause + vs_proposal_wrap 共用）；标题 `<外层>[ <内层> ]`
  - 测试 367 项全通过；见 `docs/handoff/21-proposal-tools.md`

- **0.0.77（提案监控审核期 + UI）**：
  - `vs_proposal_end`：结束瞬间回退工作区到基线、保留 proposal ref、写 end 条目；`pause?: boolean` 停止本轮
  - 新增 `ProposalTakeReview`：逐帧线性审核，通过立即 apply patch 并自动跳下一帧；拒绝当前及后续；预检/应用失败走 workspace_conflict；审核中 AI 修改工作区走 ai_modified；结束清理被拒 ref + alignment 提交 + 发 `vs-proposal-review-result`（受 requestOnDecision 控制 triggerTurn）
  - 全局单例：单提案与大提案互顶都会自动拒绝未决策帧并通知；单提案 decision 支持 reason
  - 会话切换不中断审核：审核进度写 `.pi/pi-bridge-vs/reviews/<takeId>.json`，切走只隐藏 UI，切回/重开按会话 `vs-proposal-take` end + 结果消息恢复当前帧
  - Comment UI 复用：请求设置按钮后新增“插入上下文”按钮（复制精简上下文到剪贴板：路径+行范围/新建行数+描述截断头）
  - 测试 372 项（371 通过，1 项本地模型不可达跳过）

- **0.0.78（重置命令 + 元信息回溯 + 包装描述渲染 + 上下文注入讨论）**：
  - pi 命令 `/reset-draft-repo` 完全重置草稿仓库并打断当前审核（`vs-proposal-reset` 条目）
  - 草稿提交补 `Pi-Session` / `Pi-Parent-Tool-Call`，配合 `Pi-Tool-Call` 可回溯到 pi 会话工具调用
  - 包装渲染器底部显示 `proposalDescription`（小号灰斜体）
  - 插入上下文改为附加到下一次评论讨论提问（VS Code 评论 API 无预填回复框能力）

- **0.0.79（新建文件占位 + 多文件帧原子导航）**：
  - 新增文件帧先创建空占位文件供审核，通过写内容/拒绝删除；占位文件对草稿捕获临时忽略；去掉错误回退打开无关文件
  - 多文件帧仍为一帧原子审批，评论标题栏加左右箭头查看帧内各文件（边界隐藏箭头，不循环）

## 最近结构与关键文件

- 翻译：
  - `src/bridge/translate.ts`：requestTranslation（POST `{text}` → `{text}`，校验 URL/http/https/超时 15s）
  - `src/bridge/translate-gate.ts`：wait gate 标题/文案/gatedToolCallIds/shouldHold
  - `src/in-pi/index.ts`：in-pi 扩展；message_end 记录 gate，tool_result await ctx.ui.confirm；另有 vs_propose_single / vs_pause / 提案监控工具与 tour 工具
  - `src/view/chat/host.ts`：translateText 并发代理；`thinkingTranslationState` → InteractionHost.setThinkingTranslationBusy
  - `src/view/interaction/host.ts`：wait gate 自动放行/等待集合/自动确认；`InteractionPanel` 固定答完延迟关闭
  - `webview-src/TS/chat/thinking/rules.ts`：initialThinkingOpen / finishedThinkingOpen / canTranslateThinking(enabled,open,done) / splitThinkingLines / isTranslateInProgress
  - `webview-src/TS/chat/thinking/translate.ts`：LineRun 手动/自动统一滑动窗口 2、逐行替换、busy 上报
  - `scripts/mock/translate-server.mjs`：mock 接口（等长返回 / 每字符延迟）
- 翻译配置：
  - package.json：VS Code 独立分类「翻译」含 `translate.enabled`（思考过程翻译开关）、`translate.endpoint`、`translate.autoLatestThinking`、`translate.waitBeforeTool`
  - 设置面板 `src/view/settings/vscode-settings.ts`：`其他` 父分类下挂 Token 总结/交互面板/代码提案/翻译；`下拉板` 下挂 轮次/状态/通知；`样式` 下挂 7 个属性分类
- 思考：
  - `webview-src/TS/chat/thinking.ts`：createThinkingBubble(active/historical)、data-think-done、临时翻译状态位、markThinkDone 幂等封口
  - `webview-src/TS/chat/markdown/stream.ts`：新增 getMarkdownRaw(host) 供翻译取原文
  - `webview-src/TS/chat/segments.ts` / `protocol/patches/{bubbles,tools}.ts`：封口兜底触发点
  - `webview-src/TS/chat/hover-expand.ts`：contextmenu capture 固定 hover-open
- 交互与界面：
  - `webview-src/TS/chat/input/styles.ts`：applyTranslateSettings
  - `webview-src/css/bubbles.css`：think-translate-status 临时占位/转圈、think-lines-translated、think-line、白色 flash
  - `webview-src/interaction.css`：tool-picker 两列
- 测试：`scripts/test/` 367 项（新增 draft-repo、proposal-tools）
- 草稿仓库/工作区数据：见 `docs/handoff/20-draft-repo.md`

## 不可回归的细节 / 坑

- 交互层：输入区必须高于空会话页/消息区；透明浮层必须 `pointer-events:none`；顶栏展开层高于输入区，滚动条高于输入区
- 等翻译闸门必须在 **tool_result**（工具执行完、模型请求前），不能用 tool_call（会变成审核/阻塞工具执行）
- `tool_result` hook 无 `terminate` 字段，取消等待用 `ctx.abort()`；工具已执行副作用不回滚
- 等待闸门自动放行依赖前端 busy 上报；翻译结束/无翻译时宿主不应弹窗
- 翻译手动/自动均按行切分、最多 2 行在途，可乱序落位；重复触发进行中的翻译幂等忽略
- 翻译只看前端临时 DOM 层，不写缓存/不落盘；收起/禁用/失败还原原文；原文 DOM 保留（markdown 流状态不破坏）
- 历史思考块（快照）永远收起不看配置；只有新气泡在封口瞬间消费 thinkCollapsed；默认 false
- `thinking_end` 不是唯一封口信号，必须在正文/工具/消息边界兜底且幂等
- hover 展开块右键时先转手动展开，否则菜单移动触发 mouseout 收起
- `pi-tool-picker` 通过 `editor` + 暗号 `title === "pi-tool-picker"` / `prefill.startsWith("@@pi-tool-picker@@")` 传 JSON，宿主解析为 `UiRequest.toolPicker`，前端两列勾选
- 设置项：`pi-bridge.style.thinkCollapsed` 默认 false（用户本地旧配置如显式为 true 会覆盖）；翻译配置全部在独立「翻译」分类，但自定义设置面板嵌套在「其他 → 翻译」
- in-pi 扩展改了必须重启 pi 才生效；设置类型生成改 package.json 后必跑 `npm run gen:settings`

## 文档地图

- 入口：`docs/HANDOFF.md`；记忆：`00-memory.md`；结构：`01-structure.md`
- 历史 02/03/04；提案 05；配置测试待办 06；飘点/展示/渲染器 07/08/09
- 前端拆分 10..16；ls/find 17；tour 18/19；通知板拆分 11

## 下一步 / 注意

- 翻译后续可能讨论：自动翻译触发时机/切分策略（目前换行）、公开接口协议适配、翻译错误提示
- 如需调整等待闸门是否仅在有翻译任务时生效、或增加超时/更多动作，先和用户对齐
- 前端改动小步、先确认；用户说“先回答/先别动”时不要改代码
