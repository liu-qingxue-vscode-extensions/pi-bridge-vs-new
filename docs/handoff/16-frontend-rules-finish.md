# 前端收尾规则单测（第七阶段 / last）

把剩余前端模块中的注释/行为约定抽成纯规则并补单测（不改变行为）：

- `model-picker/rules.ts` + `scripts/test/model-picker-rules.test.ts`
  - `formatPrice`（0/非法、6/4/2 位小数与去尾零）
  - `priceForModel`（provider/model 优先、model 回退、空模型 null）
  - 显示格式 `模型名 (供应商)` / `thinking: xxx`（不翻译枚举）
  - `computePopupPosition`（左右夹紧 4/6px，向上弹，上方不足翻下）
- `status-board/rules.ts` + `scripts/test/status-board-rules.test.ts`
  - `splitStatusGroups`：locked/disabled 配置驱动、pending 动态、黑名单优先、防御未进配置的黑名单 key
  - `mergeLockedPriority`：保留未展示 priority、去重、可见顺序在前
  - `slotFromMids` / `insertAtSlot` / `lockedOrderChanged`
- `snapshot-render/rules.ts` + `scripts/test/snapshot-rules.test.ts`
  - `findCompactedSplitIndex`（已压缩 → 未压缩分界）
  - `planSnapshotLoad`（<=40 同步；长快照尾部 16 + 头部每批 40）
  - `nextScrollAfterPrepend`（底部跟随钉底；上翻保持内容不跳）
- 测试 256 项（255 通过，1 项本地模型不可达跳过）。
