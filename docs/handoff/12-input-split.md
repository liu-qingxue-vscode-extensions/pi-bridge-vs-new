# 输入区拆分（第三阶段）

- `webview-src/TS/chat/input.ts`（335 行）拆成目录：
  - `input/rules.ts`：纯规则（发送按钮状态 / 溢出滚动判断 / prompt gate / styleVars 解析）
  - `input/height.ts`：自动高度、底部留白（`syncPadding` / `autoGrow` / `autoGrowNow`）
  - `input/styles.ts`：`applyStyleVars`（先清旧 --pi-*、`hoverExpand`/告警阈值/状态栏配置解析）
  - `input/gate.ts`：`setPromptGate`
  - `input/cwd.ts`：`showCwd`
  - `input/send.ts`：发送按钮状态、发送动作、`setAgentState` / `setCompactionBusy`
  - `input/clipboard.ts`：正文复制补偿（keydown 拍选区快照）
  - `input.ts`：对外入口（保留原有导出名与 `setupInput`）
- 原注释里的行为约定转成 `scripts/test/input-rules.test.ts`：
  - 发送按钮双重身份：空闲发送 / 忙碌点击中断 / 仅压缩忙碌提示「点击中断压缩」
  - 溢出滚动判断：`scrollHeight > clientHeight + 1`
  - prompt gate 只有显式 `allowed=false` 才锁
  - hoverExpand JSON 解析（坏 JSON/非数组回 `["tokenSummary"]`，过滤非字符串）
  - 上下文占比告警阈值（缺省/非法/负数回 1，0 合法）
  - 状态栏项目总数（非正数回 4）与 JSON 字符串数组解析
- 外部调用方仍从 `./input.js` 导入，行为不变；测试 235 项（234 通过，1 项本地模型不可达跳过）。
