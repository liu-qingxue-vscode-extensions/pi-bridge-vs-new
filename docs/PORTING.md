# 迁移清单（旧仓 → 新仓）

> 旧仓 `/home/liuqingxue/Projects/pi-bridge-vs` 是"要做哪些事"的清单；
> 新仓的差别只有两点：**pub-type 统一类型** + **更薄的分层**。
> 每完成一块就把它标成 ✅；未接的代码可以躺在 src/ 里，但**不能有入口**。

## 状态图例

- ✅ 新仓已接（前端 → 后端 → pi → 前端 全通）
- 🚧 部分接 / 待验证
- ⬜ 未接（旧代码已迁移在 src/ 里，等接线）
- ❌ 新仓还没写

## 硬性约定（踩过的坑）

1. **冷启动只能由用户动作触发**：发第一条消息 / 敲斜杠 / 点模型·思考 / 点重载…
   打开面板、打开调试板、webview ready、看快照 **绝不能** 拉起 pi。
2. **一个事实只有一个写入者**；状态只放"事实"（proc / ready / lastErr）。
3. **事件只有一个出口**：`PiClient.onEvent(PiAllEvent)`。
4. **类型从 pub-type 派生**，不手写第二份；switch 用 `never` 守卫穷尽性。
5. 前端发的消息、后端推的消息，形状以 `pub-type/backend-msg.ts` / `frontend-msg.ts` 为准。

---

## ① 侧栏 chat（第一块板子）

| 前端消息 | 新仓处理 | 状态 |
|---|---|---|
| `ready` | Chat 视图：styleVars / cwd → onReady(main) → snapshot + modelInfo | ✅ |
| `getTheme` | Chat 视图 → getCurrentTheme | ✅ |
| `webviewLog` | Chat 视图 → 输出面板 | ✅ |
| `prompt` | ChatHost → pi.send(prompt / busy 时 steer) | ✅ |
| `abort` | ChatHost → pi.send(abort) | ✅ |
| `compact` | ChatHost → pi.send(compact) | ✅ |
| `listCommands` | ChatHost → pi.send(get_commands) → post commands | ✅ |
| `listModels` | ChatHost → 磁盘目录 + enabledModels（不拉 pi） | ✅ |
| `listThinkingLevels` | ChatHost → pi get_available_thinking_levels + get_state | ✅ |
| `setModel` / `setThinkingLevel` | ChatHost → pi.send | ✅ |
| `openInEditor` / `openCompaction` | 旧 chat-view 有 → openToolInEditor | ⬜ |
| `noticeRemove` / `noticeClearAll` | ChatHost → chatState.removeNotice / clearNotices | ✅ |
| `reloadPi` | ChatHost → pi.reload() + reset + switch_session 切回 + replay | ✅ |
| `changeCwd` | ChatHost → 输入框 → pi.setCwd + reload | ✅ |
| `newSession` / `renameSession` / `openSessions` / `cloneSession` / `forkSession` | ChatHost → SessionController → sessionActions | ✅ |
| `interactionFocus` | ChatHost → InteractionHost.focus | ✅ |
| `openSettings` | ChatHost → 设置面板（互斥协调器） | ✅ |
| `openSkills` | ChatHost → 技能面板（panelSwitch + refresh） | ✅ |
| `command*`（按钮容器） | ChatHost → CommandController（rail / 配置页 / 参数收集） | ✅ |

### pi 事件 → 聊天渲染（format-backend）

| 事件 | 状态 |
|---|---|
| `message_start` / `message_update` / `message_end` | ✅ |
| `tool_execution_*` / `message_start(toolResult)` | ✅ |
| `agent_start` / `agent_settled` / `queue_update` | ✅ |
| `compaction_start` / `compaction_end` | ✅ |
| `auto_retry_start` / `auto_retry_end` | ✅ |
| `extension_ui_request(notify)` → 通知 | ✅ |
| `stderr` → 通知 | ✅ |
| `bash` 的 `cmdSummary`（bash-parser 摘要；实时/重放/快照重建三路都推） | ✅ |
| 修复：实时 `toolcall_end` 的 `toolEnd.args` 形状（应为 `{ args }`，之前直接塞参数对象导致 bash 命令渲染不触发、残留原始 JSON） | ✅ |
| bash 输出 ANSI 转义序列渲染（颜色/粗体等 → span，其余控制序列丢弃；`webview-src/TS/chat/ansi.ts`） | ✅ |
| `extension_ui_request(select/confirm/input/editor)` → 交互面板 | ✅ |
| `entry_appended(custom: vs-proposal / vs-answer / vs-tour)` | ⬜ 提案/剧本 |
| `entry_appended(compaction)` → 重建会话界面（`rebuildAfterCompaction`） | ✅ |
| `thinking_level_changed` / `model_change` → modelInfo | ✅ |
| 顶栏电池：`modelLimits`（读 models.json + models-store.json，纯 id 与 provider/id 都登记）+ 前端剩余百分比（含 totalTokens 兜底） | ✅ |

## ② 调试板（第二块板子）

| 项 | 状态 |
|---|---|
| 缓冲 / 折叠 / 重放 / 清空 / 导出 | ✅ |
| 消息格式按 `DebugMessage`（pub-type） | ✅（本轮修） |
| 打开调试板不启动 pi | ✅（本轮修） |

## ③ 交互面板（extension_ui_request 回复桥）

| 项 | 状态 |
|---|---|
| `InteractionPanel` + `interactionHint` + `uiResponse` → `pi.reply` | ✅ |
| `pi-bridge:` 内部请求（vs_symbols / vs_hover …） | ⬜ |
| 前端脚本入口 `interaction.ts` 打包 | ✅ |

## ④ 会话面板

| 项 | 状态 |
|---|---|
| `SessionStore`（读 sessions 目录 + cwd 映射） | ✅ |
| `SessionPanel` + `session-host` + `session-actions` + `SessionController` | ✅ |
| `pushTitle`（顶栏会话名） | ✅ |
| `replay()`（读会话文件 → ChatState） | ✅ |
| `applyPendingSession()`（发消息前生效） | ✅ |
| `reloadPi` / `changeCwd` | ✅ |
| 完整历史面板取消 → 改为开关 `pi-bridge.sessions.showFullHistory`（完整历史/压缩后 + 紫色标注 + 分界线） | ✅ |

## ⑤ 设置面板

| 项 | 状态 |
|---|---|
| `SettingsPanel` + `settings-host` + `settings-actions` + `settings-post` + `settings/extensions` | ✅ |
| `settingsReady` / `reloadSettings` / `saveSettings` / `addApiKey` / `removeAuth` | ✅ |
| `openSettings`（侧栏 ⚙ → ChatHost → actions.open） | ✅ |
| `pi-bridge.showSettings` / `pi-bridge.showSessions` 命令入口 | ✅ |
| 面板互斥（`view/panel-switch.ts`：会话 / 设置 / 技能，含侧栏 toggle） | ✅（skills ⑥ 注册后自动生效） |
| 样式配置变化 → `settingsPanel.refreshStyle()` 热刷新 | ✅ |
| 前端打包入口 `webview-src/settings.ts` → `dist/webview/settings.js`（此前 build 清单漏了它） | ✅ |
| `FieldView` / `settings` 消息按 pub-type 收紧为必填 + `null` | ✅ |

## ⑥ 技能面板

| 项 | 状态 |
|---|---|
| `SkillsPanel` + `skills-host` + `skills-actions` + `skill-scan` | ✅ |
| `openSkills`（侧栏 → ChatHost → panelSwitch + refresh） | ✅ |
| `skillOpenFile` / `skillDelete` / `skillHide` / `skillCreate` / `skillInsert` / `skillAsCommand` | ✅ |
| `closeAfterAction`（注入/发送后关面板 + 焦点回输入框） | ✅ |
| `pi-bridge.skills` 配置变化 → 已打开面板重扫 | ✅ |
| `pi-bridge.showSkills` 命令入口 | ✅ |
| 前端打包入口 `webview-src/skills.ts` → `dist/webview/skills.js`（此前 build 清单漏了它） | ✅ |
| `SkillView` / `SkillMessage` 按 pub-type 收紧为必填 + `null` | ✅ |
| 修复：`deleteSessionFile` 对目录(技能目录)回落时用 `fs.rm -r` 而非 `unlink`(会 EISDIR) | ✅ |

## ⑦ 自由按钮容器 + 配置页

| 项 | 状态 |
|---|---|
| `readCommands` → `railCommands` 推送（ready + 配置变化 + 增删改后；托管图标转 webview URI + data URI 兜底） | ✅ |
| `CommandPanel` + `command-host` + `command-store` + `command/controller` | ✅ |
| `commandNew` / `commandEdit` / `commandDelete` / `commandMove`（同容器拖拽重排） | ✅ |
| `commandRun`（无参 / 全固定值直发 / 串行弹窗 / 独立窗口经交互面板） | ✅ |
| 独立窗口参数收集（`command/params.ts`：pushMany / dropTask / resolved；`InteractionHost` 本地答复分流） | ✅ |
| 图标物化（复制进 globalStorage/icons/、换图清旧图、删除清图标） | ✅ |
| 配置页保存（父亲约束二次校验 + normalizeItem） | ✅ |
| 前端打包入口 `webview-src/cmd-config.ts` → `dist/webview/cmd-config.js`；面板加载 `cmd-config.html` | ✅（原来加载不存在的 `command.html`、build 清单也漏了） |

## ⑧ 完整历史 / 编辑器 / 讲解

| 项 | 状态 |
|---|---|
| `HistoryPanel` + `replay.ts` + `session-file.ts` | ⬜ |
| `virtual-docs.ts` + `editor-open.ts` + `patch-reverse.ts` | ⬜ |
| `walkthrough.ts` + `tour-player.ts` | ⬜ |

## ⑨ in-pi 扩展（提案 / 回答 / 剧本）

| 项 | 状态 |
|---|---|
| `src/in-pi/index.ts` 打包（`dist/in-pi/index.mjs`）+ 启动参数挂载 | ⬜ |
| `proposal.ts` 定位/diff + `proposal-comments.ts` 编辑器 UI | ⬜ |
| `proposalAction`（accept / reject / acceptAll / rejectAll / setAutoContinue） | ⬜ |
| 提案功能本身：**待设计定稿** | ⬜ |
