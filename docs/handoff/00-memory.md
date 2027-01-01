# 记忆记录（压缩前快照 · 0.0.74 已提交 + 0.0.75 待提交）

> 给下一次压缩/接手的“脑子”；细节按需翻 `docs/handoff/01..21`。

## 当前状态

- 仓库：`/home/liuqingxue/Projects/pi-bridge-vs-new`
- 最新提交：`bfe37c9 0.0.74`（提案监控审核期 + 会话恢复 + 重置命令 + 精简上下文 + UI 修正）
  - 前序：`a7c4d6d 0.0.73`（提案监控三工具/单提案改名）、`453585e 0.0.72`（草稿仓库）、`894a61a 0.0.71`（剧本迁移）、`cd434ea 0.0.70`（tool picker 两列）
- 工作区待提交（0.0.75）：新建文件空占位审核、多文件帧箭头导航（标题栏左侧）、工具描述/文档同步、注释讨论上下文复制精简等
- 测试：**380 项（379 通过，1 项本地模型不可达跳过）**
- 编辑器：**codium**；`npm run pack` 后必须**完全退出重开**，只 reload 不生效
- 提交约定：用户自己 commit；给提交词时**必须以版本号开头**；用户说不要提交词时别主动给
- 每轮流程：`npm run compile` → `npm test` → `npm run pack`
- 改 `package.json` contributes.configuration 后必须 `npm run gen:settings`；改 in-pi 扩展后需重启 pi（点 ⟳ 或完全退出 codium）
- 当前工具环境会出现用户审计插件的“模式切换”（readonly 等）；被拒绝时不要误以为自己代码坏了

## 用户偏好 / 硬规则

- 全程中文；有疑惑立刻问；不确定的语义/边界先交流再动手
- 先给框架与从属关系再动手；用户重视心智模型；偏好“不要打补丁，要体系更优”
- 不自作主张提交 Git；只给提交词
- 单文件尽量 < 400 行（复杂模块要拆）；注释简洁中文；长决策写 `docs/`，前端迭代注释要转成测试
- 禁 `as`（测试/协议边界极少数例外）；类型契约以 `pub-type` 为唯一真相；内部字段必填、空用 `null`；外部输入 `?`/`unknown` + 运行时校验
- pi 事件唯一出口 `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 是处理第一行
- 冷启动只能由用户动作触发（打开面板/replay/webview ready/看快照绝不拉起 pi）
- 破坏性动作走 `AgentRuntime.guard()`
- 命令输出克制：禁止 cat/整文件/海量输出；用 head/tail/精确 grep/Python 切片
- 前端工具输出单行上限 120 字符（`MAX_TOOL_OUTPUT_LINE_CHARS`）
- 语音转写：「绘画」= 会话；「插画」= 插话；「顿号」常指分号 `;`；「双按符号」= `&&`；「派」= pi
- 价格统一人民币 `¥`
- 设置项不要过度收拢；按同一语义属性族 + 同一值编码 + 有限稳定对象拆分
- UI 要求：说明与 Diff 视图彻底分开；Diff 不显示 git 头/`index`/`@@`/no-newline 元信息；底部留白避免横向滚动条遮挡；按钮用 `|` 分隔；工具调用回溯需带 session/id

## 里程碑（0.0.66 → 0.0.75）

- **0.0.66**：聊天页交互层级（输入区 z20 高于消息/空会话页，滚动条 30、顶栏 40；空会话页 pointer-events none）
- **0.0.67**：设置分类重组（删除 autoClose；其他/下拉板父分类；翻译独立分类）
- **0.0.68**：思考过程翻译（手动右键按行、自动按行、滑动窗口 2、临时 DOM 译文不缓存不落盘、白色闪烁）；思考块收起语义重构（历史一律收起、新气泡封口按 `thinkCollapsed` 默认 false、`markThinkDone` 幂等封口）
- **0.0.69**：等思考翻译闸门（`translate.waitBeforeTool`，放在 `tool_result` 阶段；开启且翻译忙才确认，翻译结束自动放行；取消 `ctx.abort()`）
- **0.0.70**：tool picker 两列；文档快照
- **0.0.71 → 0.0.72**：剧本/工作区数据本地化 + 草稿仓库
  - 数据统一放 `<workspace>/.pi/pi-bridge-vs/`：`meta.json`、`tours/`、`drafts/repo.git/`、`reviews/<takeId>.json`
  - `src/bridge/workspace-data.ts`：路径 + 主仓库 `.git/info/exclude` 自动排除 `.pi/pi-bridge-vs/`（不改 `.gitignore`；非 git 跳过）
  - 草稿仓库：独立 bare git（`--git-dir` + `--work-tree=<workspace>`），仅 Git 仓库路径生效；创建时记 `meta.mainHead`，不复制主仓历史；尊重 `.gitignore`，强制排除 `.pi/pi-bridge-vs`；tool_result 后 `add -A` + `diff --cached --quiet`，有变化才 commit；按工作区串行队列
  - pi 命令 `/create-draft-repo`（幂等，拒绝记忆在 globalState `pi-bridge.draftRepo.deniedWorkspaces`）；非 Git 路径不生效
- **0.0.73**：提案监控三工具 + 单提案改名
  - 旧提案工具 `vs_propose` → `vs_propose_single`（旧会话 `vs-proposal` 数据不变）
  - `vs_proposal_start` / `vs_proposal_wrap` / `vs_proposal_end` 保持此名；描述里用“提案监控/录制”概念
  - start 要求 Git 仓库，缺草稿仓库自动创建；非 Git 报错；不向 AI 暴露草稿仓库内部概念
  - 监控模式顶层只允许 `vs_proposal_wrap` / `vs_proposal_end`；普通工具必须通过 wrap 包装（嵌套防拦截）
  - wrap：`tool/args/proposalDescription?`；`args` 必须结构化对象（不能 JSON 字符串）且匹配目标工具原生 schema（如 edit 用 `path + edits`）；禁包 start/end/vs_pause/自身；透传内层结果
  - end：`pause?: boolean`（true 返回 terminate 停本轮）；单提案/监控全局单例互顶自动拒绝并通知
  - 通用包装渲染器 `renderers/wrapper.ts`（vs_pause + vs_proposal_wrap），标题 `<外层>[ <内层> ]`；底部渲染 `proposalDescription`（小号灰斜体）
- **0.0.74**：提案监控审核期 + UI
  - end 执行：捕获最终帧 → 创建 `refs/pi-proposals/<takeId>` → 回退工作区到 startCommit → 草稿 HEAD 回 startCommit → 写 end 条目（`vs-proposal-take`）
  - `ProposalTakeReview`（与单提案共用 CommentController `pi-bridge-proposal`）：
    - 线性逐帧审核；通过一帧立即 `git apply` 并自动下一帧；拒绝当前帧则当前及后续全部未通过；最后一帧通过=全部通过
    - 每帧显示前/应用前 `git apply --check` 预检；失败 → `workspace_conflict`，全部未决策帧失败；用户改工作区不直接监听，靠预检
    - 审核期 AI 工具修改工作区（draft HEAD 前移）→ `ai_modified`，未决策帧全失败，AI 修改按普通流程保留
    - 结束：删 proposal ref、HEAD 对齐 lastDecidedCommit，工作区有差异则做 alignment commit；发 `vs-proposal-review-result`（受 `pi-bridge.proposal.requestOnDecision` 控制 triggerTurn）
    - 结果原因枚举：all_approved/user_rejected/workspace_conflict/ai_modified/superseded/cancelled/interrupted/reset/repo_error
  - 会话切换不中断审核：进度写 `<workspace>/.pi/pi-bridge-vs/reviews/<takeId>.json`（current/approvedFrames/lastDecidedCommit），切走只关 UI；切回/重开按会话 `vs-proposal-take` end + 未出结果恢复当前帧
  - pi 命令 `/reset-draft-repo`：确认后完全删除草稿仓库/reviews/meta 并按当前工作区重建；写 `vs-proposal-reset` 条目，宿主中止审核（reset 原因，跳过旧仓库清理）
  - 草稿提交元数据：`Pi-Tool`、`Pi-Tool-Call`、`Pi-Parent-Tool-Call`、`Pi-Session`、`Pi-Error`、`Pi-Proposal-Description`（JSON string/null）
  - UI：说明/Diff 彻底分开；diff 展示清理 git 头/`index`/`@@`/`\ No newline at end of file`；底部 `&nbsp;` 留白防滚动条遮挡；按钮用 `|`；单提案/大提案评论按钮顺序共用
  - 上下文注入：按钮复制精简摘要到剪贴板（文件路径+行范围/新建行数/删除/重命名 + 描述截断头 80）；VS Code 评论 API 不能预填回复框，不再自动附加提问
- **0.0.75（待提交）**：新建文件占位 + 多文件帧
  - 新增文件帧先创建空占位文件（父目录自动建），评论/打开真实路径，去掉打开失败回退 meta/无关文件；占位期间用 shadow `info/exclude` 临时排除，避免 AI 工具调用误提交占位
  - 通过时校验占位仍为空 → 删除占位后 apply patch 写入最终内容；拒绝/中止/切走会话删除空占位；切回恢复时重建
  - 一次工具调用多文件仍算一帧原子审批；帧标题栏左侧放左右箭头切换帧内文件（边界隐藏：首文件无左箭头、末文件无右箭头，不循环），打开/显示对应文件 diff；线程标题含 `[k/m] file`

## 最近结构与关键文件

- 草稿/数据：
  - `src/bridge/workspace-data.ts`：工作区数据路径、主仓库 exclude 保护
  - `src/bridge/draft/repo.ts`：init/capture/readDraftHead/listDraftCommits/patch/check/apply/setDraftHead/refs/align/restore/resetDraftRepo/setDraftTemporaryExcludes/commit metadata 解析
  - `src/bridge/draft/patch-summary.ts`：patch 摘要（路径/行范围/新增行数/删除/重命名）、`parsePatchForDisplay`（去 git 头/@@/no-newline）、`truncateDescription`
  - `src/view/draft-repo-service.ts`：自动询问创建/拒绝记忆
  - `src/in-pi/draft-command.ts`：`create-draft-repo` / `reset-draft-repo`
- 提案监控/审核：
  - `src/bridge/proposal-take.ts`：工具名常量、`vs-proposal-take`/`vs-proposal-reset` 条目、审核结果类型/解析/格式化、`vs-proposal-review-result`/内部前缀
  - `src/in-pi/proposal-tools.ts`：start/wrap/end、监控模式拦截、wrapper description 映射、resetState
  - `src/in-pi/tool-meta.ts`：所有 in-pi 工具元数据（锁弹窗同源）
  - `src/in-pi/index.ts`：注册工具、tool_call/tool_result/input 钩子、工具调用捕获（session/parent id）
  - `src/view/proposal-comments.ts`：单提案评论 UI、被顶掉自动拒绝+reason、上下文的精简摘要
  - `src/view/proposal-take-review.ts`：大提案审核状态机 + UI + 会话恢复 + 占位/多文件导航（**已超 400 行，后续应拆分**）
  - `src/bridge/proposal-session.ts`：单提案/大提案会话 JSONL 恢复解析
  - `src/bridge/proposal.ts`：单提案纯逻辑/决策/格式
  - `src/view/chat/host.ts`：`sendProposalDecision` / `sendProposalReviewResult`
  - `src/app/wire-pi-events.ts` / `wire-commands.ts`：条目/事件/命令路由（全局单例互顶、审核结果消息、prev/next file、注入上下文）
  - `webview-src/TS/interaction/controls.ts`：injected 工具着色名单（含旧 vs_propose 兼容）
- 翻译/思考：`src/bridge/translate.ts`、`translate-gate.ts`、`webview-src/TS/chat/thinking/{rules,translate}.ts`、`scripts/mock/translate-server.mjs`
- 渲染器：`webview-src/TS/chat/tool/renderers/wrapper.ts`（通用包装/描述底部渲染）；`tool-picker` 两列
- 设置：`package.json` 翻译分类含 `translate.enabled/endpoint/autoLatestThinking/waitBeforeTool`；`proposal.requestOnDecision`；`style.thinkCollapsed` 默认 false
- 测试：`scripts/test/` 380 项（draft-repo/proposal-tools/proposal-outcome/proposal-status/translate-* /thinking-rules 等；1 项本地模型不可达跳过）
- 文档：`docs/handoff/20-draft-repo.md`、`21-proposal-tools.md` 为最新功能记录

## 不可回归的细节 / 坑

- 交互层：输入区 z20 永远高于空会话页(1)；空会话页 pointer-events none；滚动条 30、顶栏 40
- 等翻译闸门在 `tool_result` 而非 `tool_call`；取消用 `ctx.abort()`；开关关/未忙自动放行
- 翻译只改临时 DOM，不缓存不落盘；手动/自动按行、最多 2 行在途；重复触发幂等；收起/关闭/失败还原
- 历史思考块一律收起不看配置；`markThinkDone` 多边界幂等封口
- 单提案全局单例：新单提案顶旧单提案/大提案、大提案顶单提案/旧大提案都要自动拒绝未决策帧 + 通知；单提案 decision 带 reason
- 监控模式顶层只放行 `vs_proposal_wrap` 与 `vs_proposal_end`；wrap 不能包 start/end/vs_pause/自身；end `pause:true` 返回 terminate
- 一次工具调用多文件仍是一帧整体原子审批，不要拆成多个半帧；帧内文件用标题栏箭头看，边界隐藏箭头
- 新建文件审核先建空占位；占位必须临时排除出草稿捕获；通过检查空占位→apply；拒绝/中止删占位；不要回退打开无关文件
- 审核期会话切换不中止：进度在 reviews/<takeId>.json；切回按会话 end 条目恢复；`vs-proposal-review-result` 到达后不再恢复
- 审核期 AI 工具修改 = draft HEAD 前移 → ai_modified；人类修改不监听，只在显示/应用前 `git apply --check` 预检，失败 workspace_conflict
- 结束清理：删 proposal ref、HEAD 对齐 lastDecided、有差异生成 alignment commit；结果消息受 `proposal.requestOnDecision` 控制 triggerTurn
- 草稿提交必须带 `Pi-Tool`/`Pi-Tool-Call`/`Pi-Session`（嵌套带 `Pi-Parent-Tool-Call`）以便回溯会话工具调用
- `vs_proposal_wrap.args` 是结构化对象，不是 JSON 字符串；必须匹配目标工具原生 schema（edit = path + edits 数组）
- 包装渲染器标题外层在前 `<外层>[ <内层> ]`；`proposalDescription` 底部小号灰斜体
- 说明/Diff 分开；diff 清理头与 `@@`/no-newline；底部留白；按钮 `|`；上下文复制到剪贴板不要塞聊天输入框
- 评论 API 无预填回复框能力，所以“插入上下文”是复制到剪贴板供用户删减粘贴
- `globalState` 键：`pi-bridge.draftRepo.deniedWorkspaces`、`pi-bridge.sessionStore`、`pi-bridge.chat.noticePanelHeights`、`pi-bridge.debug.exportPath`；globalStorage 有 icons/、token-estimates.sqlite
- in-pi 改了/扩展注入需重启 pi；package.json 配置改了必跑 gen:settings；pack 后完全退出 codium 重开

## 下一步 / 注意

- 用户当前重心：提案监控/审核体验打磨；`ProposalTakeReview` 文件过长，后续适合拆分 UI/状态/草稿操作模块
- 多文件帧目前按方案一（一帧原子审批 + 帧内箭头）；如未来要逐文件挑选需再设计子帧依赖语义
- 新建文件占位/文件跳转/箭头边界已实现但缺少自动化 UI 测试（只有 patch 摘要/草稿操作单测）
- 前端/工具描述改动小步、先对齐；用户说“先回答/先别动”时不要改代码
