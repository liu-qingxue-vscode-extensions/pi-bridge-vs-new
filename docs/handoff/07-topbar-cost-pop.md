# 顶部总花费增量飘点

- 位置：聊天顶栏 `#status-bar` 的 `#sb-cost`（本会话累计花费）处；独立 fixed 图层 `#cost-pop-layer`，避免被 `#status-bar` 的 `overflow:hidden` 裁掉。
- 样式：伤害数字风格，`+¥0.0123` 向上浮起、轻微左右漂移/倾斜、先放大再淡出；颜色金色（`--vscode-charts-yellow` 兜底 `#f0c674`），等宽数字；4000ms；系统开启减少动态效果时跳过。
- 触发：`sessionUsage` 推送带 `live: boolean`：
  - `live=true`：pi 事件（assistant/toolResult message_end、compaction、usage entry 等）触发的 `refreshUsage(true)`，且累计 cost 比上次高 → 取差值 `usage.cost - lastCost` 飘点；
  - `live=false`：会话重放/切会话/新建/清空/webview 重建基线 → 只更新 `lastCost`，不飘。
- 文件：`webview-src/TS/chat/cost-pop.ts`（飘点 DOM/随机参数/清理，最多同时 16 个）、`topbar.ts`（lastCost 与差值判断）、`format.ts`（`fmtCostDelta` 纯函数）、`webview-src/css/topbar.css`（动画）。
- 协议：`pub-type/backend-chat-msg` 新增 `SessionUsageUpdate { usage, live }`，`sessionUsage` 消息 payload 改为该对象。
- 测试：`scripts/test/cost-pop.test.ts`（增量格式化 0/负/过小/正数精度）。
