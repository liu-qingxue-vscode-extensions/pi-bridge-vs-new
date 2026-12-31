> 注：旧单提案工具 `vs_propose` 现已改名为 `vs_propose_single`；本文以下历史记录沿用旧名。

# 提案系统（0.0.41 ~ 0.0.43）


- 根因：`pi-bridge.proposalAccept / proposalReject` 原先挂在 `comments/commentThread/context`，VS Code 会把它们渲染成回复框的 form actions；回复框空内容失焦会自动收起 `.comment-form-container.expand`，按钮在 `click` 到达前就被隐藏，导致点击外面或点这两个按钮都“收起来”，按钮失效。
- 修复：`comments/commentThread/context` 只保留 `proposalReply`（回复提交命令）；`proposalAccept / proposalReject` 移到 `comments/commentThread/title` 标题栏 action bar，并补 `icon: $(check) / $(close)`（标题栏按图标渲染，带 tooltip 标题）。
- 权限条件保持：接受只在 `commentThread == pi-bridge-proposal-ready` 显示；拒绝控制器下始终显示。单提案兜底仍用 `proposal.getCurrentProposalId()`。
- 注释更新：`src/view/proposal-comments.ts` 说明不要把操作按钮放进回复框 form actions，避免回归。
- 剧本帧同样修复：VS Code 默认 `comments.maxHeight=true` 给评论正文加 `.comment-body-max-height { max-height: 20em }` 内滚容器；`TourPlayer.buildBody` 原来把「上一帧/下一帧/退出」链接追加在长讲解末尾，被 20em 截断后滚不出来也点不到。现在正文只放讲解，翻页/退出移到 `comments/commentThread/title`（补图标 `arrow-left/arrow-right/close`）；线程 `contextValue` 按帧位置设 `pi-bridge-tour-single/first/mid/last`，标题栏按 `when` 隐藏不存在的上一帧/下一帧。
- 评论正文不截断：VS Code 的 20em 限制来自官方配置 `comments.maxHeight`（boolean，默认 true，没有“数值”可调；false = 取消限高随编辑器展开）。`TourPlayer.ensureCommentBodyUncapped()` 在播放前自动把 `comments.maxHeight` 写入用户设置 false，用户无需找配置；工作区显式覆盖 true 时只告警、不改项目文件。注意这是 VS Code 全局设置，会影响所有评论区，但可彻底消除内滚截断。

### 3.18 提案自动支持创建新文件（0.0.42）

- 模型无需额外 mode 参数，`vs_propose` 自动判定：`file` 已存在 → 行级编辑（必须给 `startLine`）；`file` 不存在（ENOENT）→ 新建文件提案（`newText` 为新文件完整内容，忽略 startLine/endLine）。
- 工具描述/promptGuidelines 已写清：新建文件也走 `vs_propose`、不要用 `write` 直接落盘；宿主会先创建文件供编辑器中评论线程审核；接受保留文件，拒绝删除新建文件。
- `ProposalPayload.mode: "edit" | "create"`（内部字段；旧条目无 mode 兼容为 edit）；`create` 的 startLine/endLine 固定 1/1、oldText 为空、baseHash 为新内容哈希；`applyProposal` 对 create 拒绝按行替换；决策消息区分新文件已创建/已删除。
- 宿主 `ProposalComments`：`show(create)` 先 `createDirectory + writeFile` 创建真实文件再挂评论线程（校验文件不存在）；`accept` 保留文件并保存未保存改动；`reject` / 被新提案替换时删除创建出来的文件；create 不做编辑哈希失效判定。
- 加 `path.relative` 工作区越界校验；新增提案测试覆盖新建草稿/自动判定/既有文件缺 startLine 报错/路径越界；测试 202 项（201 通过，1 项本地模型不可达跳过）。

### 3.19 提案评论正文「说明 / Diff」单按钮切换（0.0.43）

- 撤销上一版自造的 `TextEditorDecorationType after` 行内预览（把多行新增用 `⏎` 拼成一行，效果错误；VS Code 公开 API 没有普通文本编辑器的真正 inline diff，内部 chat editing/inline chat diff 未开放，`customEditorDiffs` 是 proposed 且仅 custom editor）。
- `ProposalComments` 正文只放一个切换链接（Markdown command link + `isTrusted.enabledCommands`）：文案显示当前视图与下一次切换目标，点击通过 `pi-bridge.proposalToggleView` 在 `说明` / `Diff` 之间来回互斥切换，同一评论线程内更新，不额外打开 diff 标签。
- Diff 视图恢复完整 `diff` 代码块；说明视图只显示 explanation；顶部保留文件位置/新建文件标记；接受/拒绝仍在标题栏。
- 删除 `src/view/proposal-decorations.ts` 及 `buildProposalDecorationPlan` 相关代码/测试。
- 最终形态（见 3.22）：单个按钮在「说明 / Diff」之间来回切，不再用两个 tab 链接。

### 3.20 提案支持 oldText 唯一定位（0.0.43）

- 现有文件编辑支持两种定位方式（二选一，不可同时给）：
  - `oldText`：要替换的原文片段（LF 归一化后精确匹配，必须全文件唯一）；找不到或匹配到多处直接报错，提示补更多上下文；`newText` 替换该片段。
  - `startLine/endLine`：1-based 行范围（`endLine` 可省）；`newText` 替换整段行（空串删除）。
- `vs_propose` 参数新增 `oldText?`，在 in-pi 当场校验唯一性；工具描述/promptGuidelines 已写清优先用 oldText（不用记行号）、歧义直接报错、不要与行号混用。
- `ProposalPayload` 新增 `locate: "range" | "text"`（旧条目缺失兼容为 range）；`locate=text` 的 `oldText` 存匹配原文、`startLine/endLine` 为匹配覆盖范围，`applyProposal` 按唯一原文精确替换并保留文件 EOL（CRLF/LF）。
- 新增 `locateProposalText()` 纯函数与测试（唯一/多行/CRLF/重复/缺失/空串），in-pi 测试新增 oldText 成功/重复报错/缺失报错/与行号混用报错；测试 204 项（203 通过，1 项本地模型不可达跳过）。

### 3.21 提案讨论展示规则（0.0.43）

- 评论正文的讨论内容只在 `Diff` 视图显示；切到 `说明` 视图时只保留提案讲解，不显示讨论。
- 讨论只保存/展示**最新一轮**：`handleReply` 新提问 / `answerPendingDiscussion` 回答到达时自动把视图切回 `Diff` 并刷新；`discussion` 已简化为单个 `DiscussionEntry | undefined`（见 3.22），不保存旧轮次。
- 未回答完的提问只显示提问；回答回填后同一轮自动补齐「你 + Pi」两条。

### 3.22 提案按钮与旧设置清理（0.0.43）

- 删除两个旧提案设置：`pi-bridge.proposal.autoReveal`、`pi-bridge.proposal.revealNext`（从 package.json 移除并重跑 `npm run gen:settings`）；`ProposalComments.show` 现在总是自动跳到目标位置。
- 保留 `pi-bridge.proposal.requestOnDecision`，把控制放到提案评论正文：视图切换按钮后面新增一个按钮，点击写回该设置（`writeVscodeSetting`），文案是**动作指向**：
  - 当前开启（决策后立刻发请求）→ 显示「决策后不自动发请求」
  - 当前关闭（只注入上下文）→ 显示「决策后立即发请求」
- 设置变化会触发评论线程刷新（`onDidChangeConfiguration` 监听）；按钮与视图切换同一行，命令 `pi-bridge.proposalToggleRequest`。
- 讨论简化：`discussion` 从数组改为单个最新轮次（`DiscussionEntry | undefined` + `pendingAnswer`），不再保存/关心旧轮次；仍只在 Diff 视图显示。

### 3.23 提案按会话持久化与恢复（0.0.43）

- 单例是**会话级**：每个会话最多一个待审提案；切会话时只显示该会话自己的待审提案。
- 存储直接复用 pi 会话 JSONL，不另存 sidecar：
  - `vs-proposal`：pi.appendEntry 写入 `type=custom,customType=vs-proposal`
  - `vs-proposal-decision`：pi.sendMessage 写入 `type=custom_message,details=ProposalDecision`
  - 新增 `src/bridge/proposal-session.ts`：沿 parentId 活跃路径取最新 `vs-proposal`，若尚无同 ID 的 decision 则恢复；旧条目无 locate 兼容 range。
- 恢复时机：会话加载/切换时（SessionReplay.replay → SessionController.onSessionDisplayed → ProposalComments.onSessionDisplayed）；空会话/新建/changeCwd 调 `clearCurrent` 清卡片；切走不删除已创建的新建文件（切回来可恢复），只有拒绝才删。
- 实时提案到达时通过 `sessions.resolveActiveSessionFile()`（get_state / rendered / pending）绑定到当前会话；同会话替换旧 create 提案仍清理旧文件。
- 恢复提案在 pi 未启动时接受/拒绝：`ChatHost.sendProposalDecision` 先 `applyPendingSession()` 并允许 pi 懒启动（用户动作触发），决定会写进会话 JSONL；本进程内 `decided` 集合兜底阻止落盘前恢复竞态。
- 新增 `pendingProposalFromSessionText` 单测（未决/已决/最新替换/分支活跃路径/坏行）；测试 205 项（204 通过，1 项本地模型不可达跳过）。

---

## 工具描述适用边界（0.0.52 起）

`vs_propose` 的 `description` / `promptSnippet` / `promptGuidelines` 明确限定主动使用场景，避免误导模型默认所有修改都走提案：

- 用户明确要求把修改做成提案/先审核；
- 用户希望与 AI 协作，以慢而精的方式逐步审阅、打磨修改；
- 以用户学习为核心目的之一（希望看到 diff 和解释后再决定是否接受）。

其他日常修改直接使用原生 `edit/write`；提案不是默认修改方式。新建文件走提案也仅在上述适用场景下。
