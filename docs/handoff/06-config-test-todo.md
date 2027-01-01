# 配置 / 测试 / 待办


- 翻译配置：`pi-bridge.translate.enabled`（思考过程翻译开关）、`translate.endpoint`（翻译接口完整 URL，POST JSON `{text}` → `{text}`）、`translate.autoLatestThinking`（自动按换行翻译最新思考）、`translate.waitBeforeTool`（工具执行完、结果送回模型前，若翻译进行中则弹确认等待，翻译完成自动放行；默认 false）。
- 思考收起：`pi-bridge.style.thinkCollapsed` 默认 false，仅控制新产生的思考气泡封口时是否收起；打开会话/快照的历史思考块一律收起。
- 测试：372 项（371 通过，1 项本地模型不可达跳过；`scripts/test/`，含 draft-repo / proposal-tools / translate-* / thinking-rules 等）。
- 视觉规则配置（默认 []、代码默认层）：`pi-bridge.style.widthRules` / `heightRules` / `spacingRules` / `paddingRules` / `radiusRules` / `colorRules`；`pi-bridge.shortcuts.rules`（支持自由按钮 `cmd.<id>`）；旧零散键已不识别。
- 轮次板配置：`pi-bridge.progressBoard.closeOnJump`（默认 true，分类「下拉板:轮次」）。
- 用户 codium 设置里可能含旧 `pi-bridge.style.*FontSize` / 旧 `pi-bridge.font.*`（已不识别，可删）；字号统一为规则配置 `pi-bridge.font.rules`（字符串数组 `对象:增量`，默认 []，代码默认层给出当前默认值）。
- `pi-bridge.style.showTokenSummary` 默认 true；`tokenSummaryShareWarnPct` 默认 1（占比 > 阈值标红）；旧 `tokenSummaryHoverExpand` 已移除，改由 `hoverExpand` 控制。
- `pi-bridge.style.hoverExpand` 默认 `["tokenSummary"]`（可选 thinking/tool/compaction/tokenSummary）；`thinkCollapsed/toolCollapsed/toolFold` 已迁到「收缩与悬停」分类。
- `pi-bridge.input.insertMode` 默认 `steer`（可选 `follow_up`）。
- 字号默认层：`main:1`、`input:2`、`notice:-1`、`settings:3`、`tool:1`、`code:3`（代码默认层；用户配置按对象覆盖）。
- `pi-bridge.launch.injectInPi` 默认 `false`（in-pi 扩展注入总开关/锁）。
- `pi-bridge.proposal.requestOnDecision` 默认 `true`：决策后是否立刻触发模型请求；提案评论正文第二个按钮可直接切换（动作指向文案）。旧 `proposal.autoReveal / revealNext` 已删除，新提案总是自动跳到目标位置。
- 状态栏 `pi-bridge.status.{itemCount=4,itemWidth=112,blacklist=[],priority=[]}`。
- 之前已有：`pi-bridge.notice.onAgentDone:"vscode"`、`sessions.scope:"current"`、`sessions.showFullHistory:true`、`style.inputWidth:80`、`inputMinRows:3`、`centerColumn:true`、`toolCollapsed:true`、`toolFold`、`debug.bufferSize:"3000"`、`inputBottomGap:50`、`debug.collapse` 等。
- 用户 pi 设置 `~/.pi/agent/settings.json` 已更新：`defaultTools:["+tool_detail_get"]`、`toolDetail.alwaysEnabled:[md_inspect,ask_user_question,md_edit,sudo_run,vs_propose,vs_pause]`；旧 `toolSearch` 键兼容但已迁移。
- 插件 `pi-tool-detail` 行为：白名单（core + alwaysEnabled + 自身）完整声明/规则；非白名单顶部仍一句短目录，完整声明/rules 收起；`tool_detail_get({name})` 精确单个名字返回完整描述+参数 Schema+规则；取回后由 pi 的 active 工具机制把声明作为追加 system 更新送下一次请求；无模糊/批量/“解锁”文案；规则不回到 `<rules>`。

---

## 5. 测试 / 验证

- `npm run compile`（10 步，**mermaid 入口在 `scripts/f5/build-webview-ts.mjs` 中必须启用**，产出 `dist/webview/mermaid.js`）
- `npm test`（316 项：全通过；node:sqlite 会打 ExperimentalWarning，正常）
- **每次改完都要 `npm run pack`**（0.0.41 起）；pack 后需完全退出 codium 重开
- `npm run test:e2e:proposal`（真实 pi，vs_pause 包装 vs_propose）
- `docs/HANDOFF.md` 入口 + `docs/handoff/*.md` 分卷需要持续更新；每次改完打包只跑 `npm run pack`
- `npm run test:e2e:tool-cache`
- 诊断脚本：`/home/liuqingxue/workspace/diag-tool-detail-prompts.mjs --with-plugin`、`diag-proposal-decision.mjs [--trigger]`

---

## 6. 待办 / 已知限制

- 评论线程按钮布局（提案 + 剧本）：操作按钮一律放 `comments/commentThread/title`（标题栏只能 16px 图标）。**不要把关键按钮放进 `comments/commentThread/context` form actions 或评论正文**：前者空回复失焦会收起并在 click 前消失；后者被 VS Code 默认 20em `max-height` 内滚截断。
- 实时消息估算仅在前端计算；webview 销毁/配置重画时通过 `snapshot-estimates.ts` 用快照补；未写入 SQLite（历史读取时才缓存）。若要“实时也入缓存”可后续让宿主计算。
- 会话面板多选暂只选择 + 右键批量导出/删除/复制路径；没有面板工具栏批量动作按钮，用户说“先只做选择/右键批量”。
- 设置面板 `renderSettings` 每次全量重建（保留 collapsedState/scroll）；如需更细粒度可改增量更新。
- 旧的 `pi-bridge.debug.bufferSize` 是 string 还是 number、`compact` 30s 超时等旧待办仍存在。
- RPC pi 不热加载配置/模型/prompt/扩展：改 pi settings 后需要 `⟳` 重启或 reload；设置面板保存只清 dirty，不重画。
- 提案恢复只在“会话被加载/切换/重放”时触发（当前启动不自动恢复上次会话）；会话 JSONL 是唯一持久化来源，不另存 sidecar。讨论只存内存最新轮（不持久化）；恢复提案在 pi 未启动时接受/拒绝会由用户动作触发 pi 懒启动。
- `docs/HANDOFF.md` 只是入口索引，长篇实现写进对应 `docs/handoff/` 分卷。
- 新一轮方向：阅读保护（输出阈值/截断）尚未实现；模式/路径权限的扩展化问题仅调研未动代码。
- 讲解剧本目前用真实文件 + git diff 重定位；跨文件搬移/大重构默认判失效（旧代码块同文件精确搜索兜底）；如需跨文件搜索可再议。
- pi-audit 的 bash 路径提取仍是保守 token 级；路径审核的 `paths.json` 读黑名单/写白名单默认值可继续调。
