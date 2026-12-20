# ARCHITECTURE — 分层与活跃作业仲裁（Runtime 框架）

> 目的：把「谁在跑 / 谁可以打断谁 / 中断后怎么等它真的停下」从散落各处的 if 判断
> 收拢成**一个事实源 + 一张策略表 + 一个闸门**，避免每加一个动作就漏一次弹窗。
> 相关实现：`src/runtime/policy.ts`、`src/runtime/agent-runtime.ts`

## 1. 四层从属关系

```
前端 webview（纯显示 + 发意图）
   │ BackendMessage（snapshot?patch / agentState / compactionStart/End …）
   │ FrontendMessage（prompt / compact / abort / switchSession / newSession / reloadPi …）
   ▼
L3 适配层：main.ts / ChatHost（只做消息路由）/ SessionActions / panels
   │ 用户动作 → runtime.guard(action, run)
   ▼
L1 运行时层：AgentRuntime
   · 权威事实 RuntimeFacts（由 pi 事件归约）
   · 事件驱动的等待原语（whenAgentIdle / whenCompactionIdle）
   · 统一中断闸门（confirm → abort → 等空闲 → run）
   │ pi.send(RpcCommand)
   ▼
L0 协议管道：PiClient（spawn / 请求等待表 / 事件流 / 状态缓存）
   ▲ 事件（PiAllEvent：stdOutEvent + stderr/pi_exit/…）
   │
L2 投影层：ChatState（气泡/通知）/ ChatStatus（模型/思考）/ SessionStore 缓存 / cmdSummary
   只消费事件与读文件，绝不发命令、不做仲裁
```

规则：

- **一个事实只有一个写入者**：活跃相位只由 `AgentRuntime` 写；界面状态只由 `ChatState` 写。
- **动作只能从闸门进**（会打断活跃作业的那些）；只读动作永远不经过闸门。
- **前端不猜状态**：长操作（压缩）的转圈/忙碌只由 pi 事件驱动，点击只发意图。

## 2. RuntimeFacts（三个正交事实）

```ts
interface RuntimeFacts {
  agent: "idle" | "running";          // agent_start / agent_settled / abort 回执 / pi_exit
  compaction: "idle" | "compacting";  // compaction_start / compaction_end / pi_exit
  transport: "ready" | "reloading";   // duringReload(reload / changeCwd)
}
```

- `agent_start` → running；`agent_settled` → idle；`abort` 回执 → agent idle
  （pi 的 `session.abort()` 内部会 `waitForIdle`）
- `compaction_start` → compacting；`compaction_end` → idle
- 会话替换成功回执（`new_session` / `switch_session` / `fork` / `clone` 且未 cancelled）→ 活跃事实归零
- `pi_exit`（进程退出/被杀）→ 活跃事实归零并唤醒所有等待者

## 3. 中断的事实：pi 的 `abort` 能取消压缩

核对安装的 pi 实现（`agent-session`）：

```
session.abort() =
  abortRetry() + abortCompaction() + abortBranchSummary() + agent.abort() + waitForIdle()
```

所以 RPC `abort` **同时**停当前回复和压缩。Runtime 的 `abortActiveAndWait()`：
发 `abort` → 用事件等待 `agent idle` 且 `compaction idle`（有 3s 兜底超时，不挂死 UI）。
TUI 里 Esc 直接调 `abortCompaction()`；RPC 没有单独命令，但 `abort` 已覆盖。

## 4. 动作 × 相位 策略表（`policy.ts`）

只读动作不进表：打开/切换面板、刷新会话列表、设置、技能、导出、导入、重命名、删除非当前会话、读历史等。

| 动作 | idle | agent running | compaction compacting | transport reloading |
|---|---|---|---|---|
| `prompt` | allow | allow（ChatHost 转 steer） | confirm「中断压缩并发送」 | reject |
| `compact` | allow | confirm「中断并压缩」 | confirm「中断并压缩」 | reject |
| `switchSession` | allow | confirm「中断并切换」 | confirm「中断并切换」 | reject |
| `newSession` | allow | confirm「中断并新建」 | confirm「中断并新建」 | reject |
| `branch`（clone/fork） | allow | confirm「中断并继续」 | confirm「中断并继续」 | reject |
| `reloadPi` | allow | confirm「中断并重载」 | confirm「中断并重载」 | reject |
| `changeCwd` | allow | confirm「中断并修改」 | confirm「中断并修改」 | reject |

- 确认后统一：`abortActiveAndWait()` → 再执行动作（动作本身不需要知道打断了什么）。
- agent + compaction 同时忙（例如 agent 跑着触发自动压缩）时标题会说明两者，
  `prompt` 也需确认（中断后按普通 prompt 发送）。
- 新增动作或新增相位时：`GuardDecision`/表类型让编译期报错，矩阵单测在 `scripts/test/runtime.test.ts`。

## 5. 动作里的闸门位置

闸门必须放在**参数收集之后、副作用之前**：

- `changeCwd`：先 InputBox 校验 → 路径没变直接提示 → guard → setCwd + duringReload(reload + 清界面)
- `branch`：fork 先 `get_fork_messages` 取锚点 → guard → fork/clone RPC + 收尾
- `switchTo`：列表/合法性校验 → guard → 预览重放（不碰 pi）+ 记 pending
- `newSession` / `reloadPi` / `compact`：直接 guard → 动作
- `ChatHost.prompt`：guard →（已把待生效会话参数 apply 到 pi）→ running ? steer : prompt

## 6. 前端的忙碌态

- `send` 按钮忙碌 = `agentBusy || compactionBusy`（`input.ts` 的 `setAgentState` / `setCompactionBusy`）；
  忙碌时按钮转圈、点击发 `abort`（压缩中点击即中断压缩）。
- 压缩按钮 spinner 与发送按钮忙碌都由 `compactionStart` / `compactionEnd` patch 驱动；
  点击压缩只发意图，取消确认时不会出现假转圈。
- 压缩落盘（`entry_appended(compaction)`）→ `SessionController.rebuildAfterCompaction()`
  从会话文件重建（摘要气泡 + 保留段），与 pi 上下文保持一致。

## 7. 明确不在闸门内的动作

- 删除会话：`session-remove.ts` 已保护「当前会话不能删」（避免文件句柄问题），不打断活跃作业。
- 导入/导出/改名：只写文件或只读，不发破坏性 RPC。
- `abort` 按钮：本来就是中断本身，直接发 `abort`（走 PiClient）；Runtime 通过回执/事件更新事实。
