# HANDOFF — 压缩/换人后先读这份

> 项目: `pi-bridge-vs-new`（把 pi 包装成 VS Code 扩展的重写版）
> 旧仓: `/home/liuqingxue/Projects/pi-bridge-vs`（只当“要做哪些事”的参考，不照抄结构）
> 功能清单: `docs/PORTING.md`；架构: `docs/ARCHITECTURE.md`
> 当前提交: `0b531b2 0.0.50`（前端收尾规则单测；前端框架 7 波重构完成）
> 前序提交: `9f64dcd 0.0.49`（前端协议类型收紧 + 状态契约）、`5a064d1 0.0.48`（Markdown 拆分）、`2873e39 0.0.47`（自由按钮容器拆分）、`70e5667 0.0.46`（输入区拆分）、`f4536b4 0.0.45`（通知面板拆分）、`649b83a 0.0.44`（前端协议层拆分）、`fc5dd68 0.0.43`
> 工作区：有未提交改动（ls 两列渲染 + 提案工具适用场景文案）；278 项测试全通过；**每次改动完成后都要 `npm run pack`**（0.0.41 起）；pack 后需完全退出 codium 重开
> **压缩前先读：`docs/handoff/00-memory.md`（重点记忆快照）**
> 用户编辑器是 **codium**；装完必须**完全退出重开**，不能只 reload
> 另一独立审核扩展: `/home/liuqingxue/Projects/pi-audit`；外部插件: `/home/liuqingxue/Projects/pi-tool-detail`（`tool_detail_get`）

---

## 硬性约定

1. **冷启动只能由用户动作触发**；打开面板、webview ready、看快照、replay、调试板绝不能拉起 pi。
2. **pi 事件唯一出口** `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 必须是 `pi.onEvent` 第一行；原始事件流只进不改。
3. **类型契约**以 `pub-type` 为唯一真相；内部字段尽量必填（空用 `null`）；外部输入用 `?`/`unknown` + 运行时校验；禁止 `as`（少数测试/旧代码例外）；`pub-type` 转发用 `export type * from`。
4. 破坏性动作走 `AgentRuntime.guard()`；只读动作不走闸门；事实只有一个写入者。
5. 单文件尽量 < 400 行；注释简洁中文；长篇决策写文档；**不提交 Git**（只给提交词）。
6. 改 `package.json` contributes.configuration 后必须 `npm run gen:settings`。
7. 每块改完跑 `npm run compile` + `npm test`，然后**必须 `npm run pack`**；pack 后需完全退出 codium 重开。
8. **不要用 grep 直接扫 codium 21MB 单行 workbench.desktop.main.js 打印大段匹配**（卡前端）；用 Python 切片小窗口读。
9. 用户语音转文字常把「会话」转成「绘画」——一律按**会话**理解、文案也写会话。
10. 用户讨厌：`as`、重复类型、`?` 滥用、静默失败、写死魔数、长注释、重复造轮子（先查 pi 原生能力）、不验证就假设可行。
11. 用户经常说“有疑惑立刻问”；方案要先讲框架/第一性原理；用户说“先别动/先回答”不要改代码。
12. **命令输出要克制**：禁止 `cat`/整文件打印/无限输出海量内容；查大文件、源码、日志必须用 head/tail/精确 grep/Python 切片或只输出计数摘要，避免把海量文本灌进上下文或界面。
13. 前端单行显示上限为 120 字符（`MAX_TOOL_OUTPUT_LINE_CHARS`，只影响显示）；长行切出的每个视觉行单独作为折叠单元上报，避免折叠计数错位。

---

## 文档分卷（docs/handoff/）

- [00-memory.md](handoff/00-memory.md)：**压缩前记忆快照（当前状态/里程碑/坑/下一步）**
- [01-structure.md](handoff/01-structure.md)：当前目录结构/模块职责
- [02-features-base.md](handoff/02-features-base.md)：0.0.24 ~ 0.0.29 特性记录
- [03-features-0.30-0.35.md](handoff/03-features-0.30-0.35.md)：0.0.30 ~ 0.0.35 特性与修复
- [04-features-0.36-0.40.md](handoff/04-features-0.36-0.40.md)：0.0.36 ~ 0.0.40 特性记录
- [05-proposals.md](handoff/05-proposals.md)：提案系统（0.0.41 ~ 0.0.43）
- [06-config-test-todo.md](handoff/06-config-test-todo.md)：配置 / 测试验证 / 待办与已知限制
- [07-topbar-cost-pop.md](handoff/07-topbar-cost-pop.md)：顶部总花费增量飘点
- [08-display-optimizer.md](handoff/08-display-optimizer.md)：前端路径/read 范围展示优化器
- [09-tool-renderers.md](handoff/09-tool-renderers.md)：工具渲染器注册表框架
- [10-frontend-protocol.md](handoff/10-frontend-protocol.md)：前端协议层拆分（第一阶段）
- [11-noticeboard-split.md](handoff/11-noticeboard-split.md)：通知面板拆分（第二阶段）
- [12-input-split.md](handoff/12-input-split.md)：输入区拆分（第三阶段）
- [13-cmdrail-split.md](handoff/13-cmdrail-split.md)：自由按钮容器拆分（第四阶段）
- [14-markdown-split.md](handoff/14-markdown-split.md)：Markdown 拆分（第五阶段）
- [15-frontend-types-state.md](handoff/15-frontend-types-state.md)：前端协议类型收紧与状态契约（第六阶段）
- [16-frontend-rules-finish.md](handoff/16-frontend-rules-finish.md)：前端收尾规则单测（第七阶段）
- [17-ls-renderer.md](handoff/17-ls-renderer.md)：ls 两列渲染器与折叠行上报

> 每卷保持短小；新增实现细节请写进对应分卷，不要把所有内容再堆回本入口。
