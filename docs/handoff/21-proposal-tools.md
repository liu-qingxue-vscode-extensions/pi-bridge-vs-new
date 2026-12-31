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
