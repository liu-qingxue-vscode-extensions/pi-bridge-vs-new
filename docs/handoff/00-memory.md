# 记忆记录（压缩前快照 · 0.0.50）

> 这份是给下一次压缩/接手的“脑子”；项目细节再按需翻 `docs/handoff/01..16`。

## 当前状态

- 仓库：`/home/liuqingxue/Projects/pi-bridge-vs-new`
- 最新提交：`0b531b2 0.0.50: 前端收尾规则单测`
- 工作区：干净
- 测试：278 项全通过
- 编辑器：**codium**；`npm run pack` 后必须**完全退出重开**，只 reload 不生效
- 提交约定：用户自己 commit；我给提交词，**提交词必须以版本号开头**（`0.0.50:`），高频小步提交
- 每轮改动流程：`npm run compile` → `npm test` → `npm run pack`

## 用户偏好 / 硬规则

- 全程中文；有疑惑立刻问，发现路径/语义不确定先交流，不要闷头猜后改完才问
- 讲架构先给框架与从属关系，再动手；用户强调“建心智模型”和“先交流技术结论”
- 不自作主张提交 Git；只给提交词（数字版本开头）
- 单文件尽量 < 400 行；注释简洁；长决策写 `docs/`，前端迭代注释要**转成测试**而不是搬走/删掉
- 禁 `as`（测试/协议边界极少数例外）；类型契约以 `pub-type` 为准；内部字段必填、空用 `null`
- pi 事件单一出口 `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 是处理第一行
- 冷启动只能由用户动作触发（打开面板/replay/webview ready/看快照绝不拉起 pi）
- 破坏性动作走 `AgentRuntime.guard()`；只读不走闸门
- 改 `package.json` contributes.configuration 后必须 `npm run gen:settings`
- 不要 grep 直接扫 codium 21MB 单行 `workbench.desktop.main.js`（用 Python 切片）
- 语音转写：「绘画」= 会话；互斥类型里的「插画」= 插话

## 关键里程碑（0.0.40 → 0.0.50）

- **0.0.40**：编辑器右键注入选中行到输入框
- **0.0.41**：提案/剧本评论线程的关键按钮移到 `comments/commentThread/title`；剧本讲解取消 VS Code 默认 20em 限高（写 `comments.maxHeight=false`）
- **0.0.42**：提案自动支持新建文件（`vs_propose` 自动判定 create）
- **0.0.43**：提案 `oldText` 唯一定位；提案按**会话 JSONL**持久化恢复（仅加载/切换会话时恢复，不拉 pi）；决策在 pi 未启动时由用户动作懒启动；删除旧 `proposal.autoReveal/revealNext`，`requestOnDecision` 在评论正文按钮切换；讨论只显示最新轮
- **顶部花费飘点**：`#sb-cost` 处 `+¥` 伤害数字风格；`SessionUsageUpdate{usage,live}` 只有 live=true 才飘；动画最终 **4000ms**
- **展示优化器 `display-optimizer.ts`**：路径在 cwd 下显示相对、否则绝对；read 的 offset/limit 转成「第 64-81 行」；`isPathInsideWorkspace` 供 grep 判断工作区
- **工具渲染器框架**：`webview-src/TS/chat/tool/`：core + registry + renderers（read/write/edit/bash/grep/vs_pause/default）；`fillToolBubble` 唯一入口；未实现阶段回落 default；`prepare/actions/setTitle` 扩展点；**折叠上报约定**：普通渲染器标记 `.fold-unit`、diff `.fold-seg`、bash `.term-line/.term-out-line`、表格折叠提示用 `.fold-more-tr`
- **vs_pause 透渲染**：顶栏显示 `<被包装工具>[vs_pause]`（如 `🔧 vs_propose[vs_pause]`）；参数/结果/details 委托被包装工具渲染器；外层结尾说明由 `details.wrapperText` 剥离后追加
- **grep 渲染器**：顶部搜索路径 + 两列表格（第一列 `文件:行号:` 按钮跳编辑器、第二列横向滚动 + sticky 首列）；顶部「查找」按钮映射 Ctrl+Shift+F，仅目标在工作区内显示；目录/单文件范围对齐，`!glob` → filesToExclude；`isCaseSensitive` 固定 false（VS Code true 才是区分大小写）
- **前端框架重构 7 波**（全部已提交，当前无 >400 行前端文件）：
  1. `apply.ts` 643→薄入口→`protocol/`（rules/state/replay/patch/host-config/host-chat）
  2. `noticeboard/`（rules/items/panel/gestures）
  3. `input/`（rules/height/styles/gate/cwd/send/clipboard）
  4. `cmdrail/`（rules/drag/render）
  5. `markdown/`（rules/stream/highlight/mermaid/events）
  6. 类型收紧：`src/view/chat/chat-post.ts` 强类型 `ChatPost`，`Chat.postRaw` 仅协议桥接；`ui` 显式 `UiState`；去掉重复 `setupInput`
  7. 剩余模块纯规则抽取 + 单测：`model-picker/rules.ts`、`status-board/rules.ts`、`snapshot-render/rules.ts`

## 最近前端结构速查

- `webview-src/TS/chat/apply.ts`：薄入口（ResizeObserver + window.message → 领域 handler）
- `webview-src/TS/chat/protocol/`：`rules.ts`（纯规则）、`state.ts`、`replay.ts`、`patch.ts`、`patches/{bubbles,tools,misc}.ts`、`host-{config,chat}.ts`
- `webview-src/TS/chat/tool/`：core + registry + renderers；新增工具渲染器要注册在 `renderers/index.ts` 并上报折叠单元
- `webview-src/TS/chat/noticeboard/`、`input/`、`cmdrail/`、`markdown/`：拆分后目录
- `webview-src/TS/chat/{model-picker,status-board,snapshot-render}/rules.ts`：收尾纯规则
- 前端规则测试：`frontend-protocol`、`noticeboard-rules`、`input-rules`、`cmdrail-rules`、`markdown-rules`、`model-picker-rules`、`status-board-rules`、`snapshot-rules`
- 宿主→前端强类型：`src/view/chat/chat-post.ts`（`ChatPost`）

## 不可回归的细节 / 坑

- 评论线程按钮一律放 `comments/commentThread/title`；不要放 `context`（空回复失焦收起）或正文（20em max-height 截断）
- 不做自造行内 diff（`TextEditorDecorationType after` 多行拼 `⏎` 已被否定）；提案评论正文单按钮在说明/Diff 间互斥切换
- 提案持久化来源只有会话 JSONL（`vs-proposal` custom + `vs-proposal-decision` custom_message details）；沿 parentId 活跃路径取最新；不另存 sidecar
- 顶部花费飘点：只有 `live=true` 才按 cost 差值飘，重放/切换/重建只更新基线
- grep 表格：每行 `.fold-unit`；表格内折叠提示必须用 `.fold-more-tr`（不能把 div 塞进 tbody）
- grep 查找：工作区外按钮不存在且宿主忽略；`filesToInclude/filesToExclude` 每次显式传（清旧范围）；`context/limit` 不映射
- `vs_pause` 结果 parts 含外层追加句：新数据按 `details.wrapperText` 剥离，旧历史按 `已通过 vs_pause 包装执行` 兜底识别
- 前端协议：`wire-pi-events` 动态转发走 `Chat.postRaw`；静态业务走强类型 `Chat.post`；无 payload 消息省略第二参数
- 测试里的 local 模型跳过项正常（127.0.0.1:8080 不可达）

## 文档地图

- 入口：`docs/HANDOFF.md`（硬约定 + 分卷索引）
- 记忆快照：`docs/handoff/00-memory.md`（本文件）
- 结构：`docs/handoff/01-structure.md`
- 特性历史：`02/03/04`
- 提案：`05-proposals.md`
- 配置/测试/待办：`06-config-test-todo.md`
- 顶部飘点/展示优化器/工具渲染器：`07/08/09`
- 前端框架 7 波：`10..16`

## 待办 / 下一步

- 当前无进行中任务
- 后续若加新工具渲染：写 `tool/renderers/<tool>.ts` + 在 `renderers/index.ts` 注册，并上报 `.fold-unit` 等折叠单元
- 后续若改前端：优先保持 `protocol/` 薄入口 + 领域 handler + `rules.ts` 纯规则测试结构
- 长期方向仍见 `06-config-test-todo.md`（阅读保护、模式/路径权限扩展化等未动）

## 教训 / 显示约束

- **命令输出必须设限**：我（助手）执行命令时禁止一次打印海量内容；先 head/tail/grep/Python 切片或只输出摘要，避免灌爆上下文和前端。
- 前端工具输出单行上限 `MAX_TOOL_OUTPUT_LINE_CHARS = 120`（只影响显示）；长行切出的视觉行逐个作为 `.term-out-line`/文本行折叠单位上报。
