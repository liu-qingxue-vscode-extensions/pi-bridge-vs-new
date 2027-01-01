# 提案录制工具（第二阶段：start / 包装描述 / end）

## 工具命名与 AI 指导

- 旧单提案工具：`vs_propose` → `vs_propose_single`（UI label「单提案」；旧会话数据 `vs-proposal` 不变）
- 提案监控三工具保持原名：`vs_proposal_start` / `vs_proposal_wrap` / `vs_proposal_end`；认知框架用“提案监控/录制”说明
- 工具描述统一用“定义 → 何时用 → 参数 → 结果/限制”结构，告知外部契约（前提必须是 Git 仓库、监控模式拦截、包装限制、当前版本 end 不回退不审核），不告知内部实现（草稿 git 路径、commit trailer、parentToolCallId、渲染器细节）
- `vs_pause` 示例目标工具改为 `vs_propose_single`；提案监控中禁止直接 `vs_pause` 且不可被 `vs_proposal_wrap` 包装

## 当前范围

- 草稿仓库继续按 tool_result 捕获每次工具调用（有变化才提交）；
- 新增三个 in-pi 工具：
  - `vs_proposal_start`：开始提案模式；要求工作区是 Git 仓库；没有草稿仓库时自动创建；记录 start 草稿 HEAD；写会话 custom entry `vs-proposal-take`（phase=start）；
  - `vs_proposal_wrap`（提案描述包装器）：包装执行目标工具，参数 `tool / args / proposalDescription?`；不白名单、不扩展普通工具 schema；
    - AI 规则明确 `args` 必须是结构化对象（不能是 JSON 字符串），且必须匹配目标工具原生 schema（如 edit 用 `path` + `edits` 数组）；
    - 禁止包装 `vs_proposal_start` / `vs_proposal_end` / `vs_pause` / 自身（避免嵌套）；
    - wrapper call id → proposalDescription 映射；内层 tool_result 的 `parentToolCallId`（支持 `/n` 祖先链）取描述，写草稿提交 `Pi-Proposal-Description: "..." | null`；
    - 透传内层 content/details，返回统一 wrapper details：`wrappedTool / innerDetails / wrapperText:null / proposalDescription / innerIsError`；
  - `vs_proposal_end`：单纯结束提案模式；捕获末尾快照、记录 end 草稿 HEAD、清模式、写 `vs-proposal-take`（phase=end）；可选 `pause?: boolean`（true 返回 terminate 停止本轮，等同 vs_pause 停顿效果）；**暂不回退工作区、不进入审核**，草稿仓库继续记录后续提交。
- 状态机：
  - 提案模式下 `tool_call` 拦截顶层普通工具调用（提示用 `vs_proposal_wrap`）；嵌套调用（带 `parentToolCallId`）放行；
  - 监控模式下顶层只允许 `vs_proposal_wrap` 与 `vs_proposal_end`；结束直接调用 end（带可选 pause），不得包装；
  - 不能重复 start；end 必须处于模式。
- 通用包装渲染器：`webview-src/TS/chat/tool/renderers/wrapper.ts` `createWrapperRenderer(name)`，注册给 `vs_pause` 和 `vs_proposal_wrap`，按 `tool` 透渲染内层工具；标题为 `<外层>[ <内层> ]`（外层在前、括号内留空格）。

## 关键文件

- `src/bridge/proposal-take.ts`：工具名与 `vs-proposal-take` 会话条目契约
- `src/in-pi/proposal-tools.ts`：三个工具 + 状态/映射/拦截
- `src/in-pi/tool-meta.ts`：三个工具的元数据（锁弹窗清单同源）
- `src/bridge/draft/repo.ts`：`Pi-Proposal-Description` trailer、`readDraftHead`
- `webview-src/TS/chat/tool/renderers/wrapper.ts`：通用包装渲染器
- `scripts/test/proposal-tools.test.ts`：状态机/包装描述/禁包/无草稿报错

## 后续

- 提案层消费 start/end 条目与草稿提交：回退、渲染小提案、前缀通过/后缀拒绝、审核状态机。

## 审核期（0.0.77）

- end 执行：捕获最终帧 → 创建 `refs/pi-proposals/<takeId>` → 工作区回退到 startCommit → 草稿 HEAD 指向 startCommit → 写 end 条目 → 宿主进入逐帧审核。
- 宿主 `ProposalTakeReview`（复用单提案 CommentController，全局单例）：
  - 线性逐帧审核；通过一帧立即 `git apply` patch 到工作区并自动跳下一帧（无箭头）；拒绝当前帧则当前及后续全部未通过；
  - 每帧显示前用 `git apply --check` 预检；应用前复检；失败则未决策帧全部按未通过，原因 `workspace_conflict`；
  - 审核期间 AI 工具执行结束若草稿 HEAD 前移（产生新提交）→ 未决策帧全部未通过，原因 `ai_modified`，该修改按普通流程保留；
  - 结束：被拒提交只从草稿记录移除（删除 proposal ref、HEAD 对齐到 lastDecided）；若工作区与最后决策提交不同则生成 alignment commit；给 AI 发 `vs-proposal-review-result`（受 `proposal.requestOnDecision` 控制 triggerTurn），原因枚举 all_approved/user_rejected/workspace_conflict/ai_modified/superseded/cancelled/interrupted/repo_error；
  - 会话切换不中断审核：审核进度持久化在 `.pi/pi-bridge-vs/reviews/<takeId>.json`（current/approvedFrames/lastDecidedCommit），切走只隐藏 UI；切回/重开按会话 `vs-proposal-take` end 条目恢复，审核结果消息（`vs-proposal-review-result`）到达后清除待恢复状态；
  - 全局单例：新单提案顶掉大提案/旧单提案、新大提案顶掉旧单提案或旧大提案都会自动拒绝未决策帧并弹通知；旧单提案决策消息带 `reason: 被顶掉`；
  - 评论 UI 复用单提案样式，动作行 `切换说明/Diff · 请求设置 · 插入上下文`；插入上下文按钮改为把精简上下文（文件路径+行范围/新建行数/删除/重命名 + 描述截断头）复制到剪贴板，用户自行删减后粘贴到评论讨论输入框。

## 补充（0.0.78）

- pi 命令 `/reset-draft-repo`：确认后完全重置草稿仓库（删除旧 repo/reviews/meta 并按当前工作区重建初始快照），打断当前监控/审核（写 `vs-proposal-reset` 条目，宿主 active review 走 reset 中止并跳过旧仓库清理）。
- 草稿提交元信息新增 `Pi-Session`（当前 pi session id）与 `Pi-Parent-Tool-Call`（嵌套调用父 id）；`Pi-Tool-Call` 指向会话工具调用 id（包装内层为 `<wrapperId>/<n>`），可回溯。
- 插入上下文按钮改为复制精简上下文到剪贴板（路径 + 行范围/新建行数 + 描述截断头），不再插入聊天输入框也不自动附到提问。
- 包装工具渲染器把 `proposalDescription` 渲染在工具块底部，小号灰色斜体（`.wrapper-note`）。

## 多文件帧与新建文件（0.0.79）

- 一次工具调用修改多个文件仍作为同一帧（整帧一起通过/拒绝，原子审批）；帧内多文件用评论线程标题栏的左右箭头切换（边界隐藏对应箭头，不循环），箭头同时切换当前文件 diff/打开位置；
- 新增文件帧：显示前先创建空占位文件（父目录自动建），评论线程挂在真实路径；通过时校验占位仍为空 → 删占位后 `git apply` 写入最终内容；拒绝/中止/会话切走时删除空占位；
- 审核期用草稿仓库 `info/exclude` 临时排除占位文件，避免 AI 工具调用捕获时把空占位提交成真实修改；
- 去掉打开不存在文件时回退到无关文件的逻辑，避免新建文件帧跳到错误文件。

## 提案工具渲染与状态（收尾）

- `vs_propose_single`：主体按 args 判定 create（无 oldText/startLine/endLine）复用 write 渲染器展示完整新文件内容；edit 复用 edit 渲染器展示 details.patch（in-pi 用 `buildProposalPatch` 生成 unified diff）；工具返回文字统一 `.proposal-note`（小号灰斜体）排在正文/diff 后；
- `vs_proposal_start` / `vs_proposal_end`：隐藏参数区，返回文字用 `.proposal-note`；
- 提案常驻状态（文字值）：`proposal` 状态项一直存在（`session_start` 初始化为 `\x1b[90m⚪ 无\x1b[0m`），按生命周期更新：
  - `idle` 无（`⚪ 无` 灰）
  - `single_review` 小提案提交后 → `📝 小提案审核中`（青）；对应 proposalId 的 decision 内部消息后回无
  - `monitoring` start 后 → `🎬 监控中`（黄）
  - `take_review` end 且有帧后 → `🔍 大提案审核中`（蓝）；对应 takeId 的 review-result 内部消息后回无（end 无帧直接回无）
  - 单提案在监控中提交不覆盖监控状态；不匹配的旧 decision/review-result 不改变当前状态；reset-draft-repo 回无；session_shutdown 清除（进程结束）
- 提案工具块颜色（前端渲染，与状态无关）：`vs_propose_single` 与 `vs_proposal_end` 工具气泡按提案结果着色——未审核灰、通过绿、拒绝红、半通过黄；由 `vs-proposal-decision` / `vs-proposal-review-result` 自定义消息的 `customDetails` 驱动（经 snapshot/replay 透传给 webview，`webview-src/TS/chat/proposal-outcome.ts` 维护 key→结果映射并刷新 DOM）；多文件/多帧统计规则：审核通过=绿，有通过帧但未全过=黄（含部分通过后中止），无通过=红；
- 包装器修复：`proposalDescription` 与 wrapperText 在 `renderDetails` 之后重挂，避免被 edit 的 diff 清空；只清理 `.wrapper-note`，不误删内层 `.proposal-note`；
- 自定义消息气泡（custom）配色由紫改黄（`.bubble.custom` / `.custom-label`）。
