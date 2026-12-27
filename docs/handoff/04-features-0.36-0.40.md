# 0.0.36 ~ 0.0.40 特性记录


- **原问题**：`estimate-store.ts` 单体同时管 DDL、版本、prepared statements、CRUD、文件清理；schema 与估算口径共用一个 `meta.version`；坏库只抛错降级为永久无缓存；事务模板重复；`pruneMissing` 在写事务里做 fs 检查；计算层依赖具体 SQLite 类；controller 直接管 DB 路径/打开/清理。
- **拆分结果**：
  - `src/bridge/estimate/types.ts`：`CachedEstimateRow` + `EstimateCache` 窄端口（计算层只依赖读/批量写）。
  - `src/bridge/estimate/schema.ts`：DDL、`SCHEMA_VERSION` / `ESTIMATE_VERSION` 分离、`configureDatabase`（WAL/foreign_keys/busy_timeout）、`withTransaction`、旧库迁移（保留同口径缓存，剔除 legacy `version`）。
  - `src/bridge/estimate/store.ts`：`EstimateStore implements EstimateCache`，prepared statements CRUD、指纹校验、`updated_at` 冲突更新、`pruneMissing` 先筛选再事务删除；构造失败关闭连接。
  - `src/bridge/estimate/open.ts`：`openEstimateStore`；仅对 SQLITE_CORRUPT(11)/NOTADB(26) 隔离备份重建，其他错误抛出。
  - `src/view/session/estimate-cache.ts`：缓存生命周期服务（路径/恢复/启动清理/关闭/降级）；`SessionController` 不再直接碰 DB 细节。
  - `src/bridge/replay-estimate.ts`：改依赖 `EstimateCache` 接口；合并重复的输入气泡估算分支，删除无效循环。
  - 测试拆出 `scripts/test/estimate-store.test.ts`（CRUD/旧库迁移/口径失效/坏库重建），`token-estimate.test.ts` 聚焦纯估算与重放；总 188 项通过。
- **未做/后续**：`sessions.updated_at` 目前只更新不做按时间淘汰；缓存容量上限/批量写入优化可后续需要时再加。

### 3.13 结构清理（0.0.38）

- **删除死代码**：`src/view/walkthrough/`（index/locate/tour-player，约 843 行）已完全被 `src/bridge/tour/*` + `src/view/tour/player.ts` 取代，整目录删除。
- **统一会话目录解析**：解析链唯一实现收口到 `pi-env.resolveSessionRoot`（CLI --session-dir > PI_CODING_AGENT_SESSION_DIR > settings.sessionDir > 默认）；`pi/settings.ts` 只做当前 agentDir 适配；删除未使用的 `resolveSessionsDir`。
- **tour 子系统目录化**：`src/bridge/tour.ts` + `tour-git.ts` + `tour-trace.ts` + `tour-types.ts` 拆成 `src/bridge/tour/{types,storage,create,edit,refresh,play-entry,git,trace,index}.ts`；`tsconfig.in-pi.json` 改为 `src/bridge/tour/**/*.ts`。
- **main.ts 拆装配与接线**：`src/main.ts` 从 490 行降到约 307 行；事件路由移到 `src/app/wire-pi-events.ts`，命令注册到 `src/app/wire-commands.ts`，配置/in-pi 监听到 `src/app/wire-watchers.ts`。事件处理顺序、命令清单、监听项均与原实现逐项对照。
- **ChatHost 拆分**：704 行降到约 320 行；队列状态与发送抽到 `view/chat/queue.ts`（ChatQueue），模型/思考/价格/状态栏偏好抽到 `model-controls.ts`（ModelControls），reloadPi/changeCwd 抽到 `lifecycle.ts`（ChatLifecycle）；`handle` 路由和跨模块不变量保留在 `ChatHost`。
- **SessionController 拆分**：重放/压缩重建/历史模式切换抽到 `view/session/replay.ts`（SessionReplay）；controller 从 457 行降到约 321 行，继续负责装配、pending session、标题与用量。
- **验证**：`npm run compile` 通过；`npm test` 190 项全过（新增 resolveSessionRoot 优先级测试）。未做拆分：`pi/client.ts`、`bridge/format-backend.ts`、`view/session/actions.ts` 仍为单一职责较大的内聚实现，后续有实际改动再做。

### 3.14 输入框滚动与交互页“提交后中断”（0.0.39）

- **输入框滚动边界修复**：
  - 根因：`#input` CSS 写死 `max-height:180px`，而 JS 用 `inputMaxRows × lineHeight` 算最大高度；字号变大后 JS 上限 >180px，CSS 先把盒子截短，JS 仍按理论 maxH 判断“不滚动”→ 内容被裁掉无滚动条（内容很多超过理论 maxH 时才滚动）。
  - 修复：移除 CSS 写死 `max-height`，由 JS 统一写 `height`；`format.ts` 新增 `computeInputHeight`；设置高度后以实际 `scrollHeight > clientHeight` 判断 `overflow-y`。新增 `scripts/test/input-grow.test.ts`。
- **交互页可选“本轮交互提交后立即中断”**：
  - 交互页底部新增默认不勾选、不持久化的 checkbox；未勾选行为不变。
  - 勾选后最后一个答案的 `uiResponse` 带 `interruptAfter: true`；宿主在把答复交给 pi **之前**先执行 `clear_queue` 并把用户插话回填输入区，再登记 `AfterTurnAbort`。
  - 中断时机：有活动工具时等全部 `tool_execution_end` 完成；无工具时等本轮 `turn_end`；若 `agent_settled` 先到则取消（本轮自然结束）。随后 `ChatHost.abortNow()` 再走统一中断（队列为空跳过 `clear_queue` 往返，尽快发 pi abort）。
  - 覆盖测试：`scripts/test/after-turn-abort.test.ts`（单/并行工具、turn_end、settled 取消、空闲忽略）、`chat-host.test.ts`（先清队列回填、工具结束后才 abort）。

### 3.15 编辑器右键注入选中行（0.0.40）

- `package.json`：新增 `pi-bridge.insertSelectionToInput` 命令、`pi-bridge.editorContext` 子菜单（label = `pi-bridge-vs`）；`editor/context` 中注册子菜单（`editorTextFocus`，`9_cutcopypaste@10`），子菜单内一项「注入到输入框」。
- `src/view/editor-snippet.ts`：纯格式化 `formatEditorSnippet` —— 输出 `` `相对路径` 第 N 行：`` / `` `相对路径` 第 N-M 行：`` + Markdown 代码块；内容含反引号时自动加长围栏；`plaintext` 不带语言标记。
- `src/view/editor-context.ts`：`buildEditorSnippet` 取活动编辑器 primary selection；无选区取当前行；多行选区按整行，选到下一行行首自动收掉空尾；路径用 `workspace.asRelativePath(..., false)`，未命名文档用 `fileName`。
- `src/view/chat/index.ts`：新增 `Chat.insertToInput(text)`，webview 未 ready 时暂存并在 ready 后补发，避免右键注入丢失。
- `src/app/wire-commands.ts`：注册命令，取活动编辑器生成片段并注入聊天输入框（自动聚焦）。
- 测试：`scripts/test/editor-context.test.ts` 覆盖单行/多行/路径/语言/反引号围栏/plaintext。

### 3.16 Markdown 渲染与高亮（调研结论）

- **聊天面板结构渲染**：`webview-src/TS/chat/marked-setup.ts` + `markdown.ts`（marked 自定义 renderer、代码块外框/语言标签/复制、Mermaid、KaTeX、HTML 白名单、流式块切分）；结构行为可在这里改。
- **聊天面板语法高亮**：`webview-src/TS/chat/highlight.ts` 用 Shiki；主题由 `src/pi/theme-loader.ts` 读取当前 VS Code 主题并随 `theme` 消息下发（兜底 dark-plus/light-plus），所以高亮颜色目前自动跟随 VS Code 主题，没有独立设置；需要时可加独立代码主题/颜色覆盖。
- **终端 pi TUI**：Markdown 渲染/语法高亮是 pi 原生（不是本扩展）；颜色来自 pi 主题的 `syntax*` / `md*` token，默认 `system` 主题从终端 ANSI 颜色推导；可通过 `/settings` 或 pi settings 的 `theme`、自定义 `<agent-dir>/themes/*.json` 调整。
