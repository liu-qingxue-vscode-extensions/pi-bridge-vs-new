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
| `openSettings` / `openSkills` | 旧 main → 各面板 | ⬜ |
| `command*`（按钮容器） | 旧 main → commandStore / command-host | ⬜ |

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
| `bash` 的 `cmdSummary`（bash-parser 摘要） | ⬜ |
| `extension_ui_request(select/confirm/input/editor)` → 交互面板 | ✅ |
| `entry_appended(custom: vs-proposal / vs-answer / vs-tour)` | ⬜ 提案/剧本 |
| `entry_appended(compaction)` → 重放会话 | ⬜ |
| `thinking_level_changed` / `model_change` → modelInfo | ✅ |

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
| 完整历史面板 `showFullHistory`（现在是提示占位） | ⬜ ⑧ |

## ⑤ 设置面板

| 项 | 状态 |
|---|---|
| `SettingsPanel` + `settings-host` + `settings-actions` + `settings-post` | ⬜ |
| `addApiKey` / `removeAuth` / `saveSettings` / `reloadSettings` | ⬜ |

## ⑥ 技能面板

| 项 | 状态 |
|---|---|
| `SkillsPanel` + `skills-host` + `skills-actions` + `skill-scan` | ⬜ |

## ⑦ 自由按钮容器 + 配置页

| 项 | 状态 |
|---|---|
| `readCommands` → `railCommands` 推送 | ⬜ |
| `CommandPanel` + `command-host` + `command-store` | ⬜ |
| `commandRun`（串行收集参数） | ⬜ |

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
