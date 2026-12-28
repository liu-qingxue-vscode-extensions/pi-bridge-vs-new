# 通知面板拆分（第二阶段）

- `webview-src/TS/chat/noticeboard.ts`（412 行）拆成目录：
  - `noticeboard/rules.ts`：纯规则（高度夹紧 / 锁定展开 / 外部点击 / 手势阈值 / tab 归一化），无 DOM 依赖
  - `noticeboard/items.ts`：单条通知 DOM（图标 / 时间 / 复制 / 关闭）
  - `noticeboard/panel.ts`：渲染、标签、高度、展开/收起、锁定、徽标
  - `noticeboard/gestures.ts`：底部把手调整高度 + 顶栏下拉/上推手势
  - `noticeboard.ts`：对外入口（保留原导出名，行为不变）+ setupNoticeBoard
- 原注释/行为约定转成 `scripts/test/noticeboard-rules.test.ts`：
  - `normalizeNoticeTab`、`normalizeNoticeHeights`
  - `clampPanelHeight`：下限 80、视口底部留 60、顶栏 top 为负按 0、结果取整
  - `resolveExpandedTarget`：锁定展开拒绝普通收起、force 强收允许
  - `shouldToggleOnTriggerClick`：已展开且锁定顶栏点击不收起
  - `shouldCloseOnOutsideClick`：面板内/工具栏/顶栏/锁定都不收起
  - `passedDragThreshold`：28px 阈值
- 外部调用方（protocol/replay、host-config、host-chat）仍从 `./noticeboard.js` 导入，行为保持不变；测试 228 项（227 通过，1 项本地模型不可达跳过）。

## 新通知自动滚到底（0.0.55 起）

- `noticeboard/panel.ts`：新通知到达且自动展开时、面板已展开时、以及高度过渡结束（`transitionend`）后，通知列表都滚到 `scrollHeight`（仅当前标签为 `notices` 时）；`.noticeList` 的 rAF 兜底确保布局生效。

- 失败 RPC 应答（`type:"response"` 且 `success:false`）在 `format-backend.ts` 转成一条 `level:"error"` 通知，文案为 `命令 <command> 失败：<error>`；成功应答不渲染。

- 缓存未命中（等价 pi TUI `notices.cacheMisses`）：`src/bridge/cache-miss.ts` 从 RPC `message_end`/`entry_appended` 复刻 `detectCacheMiss`；命中阈值（>=20000 tokens 或 >=$0.1）发一条 `level:"warn"` 的通知板通知，文案与 TUI 一致（`Cache miss...: N tokens re-billed (~$...)`）。
