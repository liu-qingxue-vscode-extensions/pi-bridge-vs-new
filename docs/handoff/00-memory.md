# 记忆记录（压缩前快照 · 0.0.59）

> 给下一次压缩/接手的“脑子”；项目细节按需翻 `docs/handoff/01..19`。

## 当前状态

- 仓库：`/home/liuqingxue/Projects/pi-bridge-vs-new`
- 最新提交：`ac24f0e 0.0.58`（单键快捷键系统 + 面板键盘交互 + 输入框虚拟文件编辑）；上一提交 `731d26c 0.0.57`
- 工作区：0.0.59 本轮改动待提交（已 pack）
- 测试：**306 项全通过**
- 编辑器：**codium**；`npm run pack` 后必须**完全退出重开**，只 reload 不生效
- 提交约定：用户自己 commit；我给提交词，**提交词必须以版本号开头**（`0.0.59:`），高频小步提交
- 每轮流程：`npm run compile` → `npm test` → `npm run pack`

## 用户偏好 / 硬规则

- 全程中文；有疑惑立刻问；不确定的语义/边界先交流再动手
- 讲架构先给框架与从属关系，再动手；用户重视心智模型
- 不自作主张提交 Git；只给提交词
- 单文件尽量 < 400 行；注释简洁；长决策写 `docs/`，前端迭代注释要**转成测试**而不是搬走/删掉
- 禁 `as`（测试/协议边界极少数例外）；类型契约以 `pub-type` 为准；内部字段必填、空用 `null`
- pi 事件唯一出口 `PiClient.onEvent(PiAllEvent)`；`debug.log(event)` 是处理第一行
- 冷启动只能由用户动作触发（打开面板/replay/webview ready/看快照绝不拉起 pi）
- 破坏性动作走 `AgentRuntime.guard()`；只读不走闸门
- 改 `package.json` contributes.configuration 后必须 `npm run gen:settings`
- **命令输出要克制**：禁止 `cat`/整文件打印/无限输出海量内容；查大文件、源码、日志必须用 head/tail/精确 grep/Python 切片或摘要
- 前端工具输出单行上限 **120 字符**（`MAX_TOOL_OUTPUT_LINE_CHARS`，只影响显示）；长行切出的每个视觉行单独作为折叠单元
- 不要 grep 直接扫 codium 21MB 单行 `workbench.desktop.main.js` 用 Python 切片
- 语音转写：「绘画」= 会话；互斥类型里的「插画」= 插话；「顿号」常指分号 `;`；「双按符号」= `&&`

## 里程碑（0.0.56 → 0.0.59）

- **0.0.56**：失败 response → error 通知；cache-miss 检测（复刻 pi detectCacheMiss，warn 通知）；通用 heredoc 头尾保留
- **0.0.57**：顶栏状态改为“最近事件单标签，下一个事件覆盖”：空闲/工作中 · 思考/工作中 · 输出/工作中 · 生成参数 <工具名>/工具完成失败/压缩/重试/队列/改名/思考等级/扩展通知等；等待交互时显示「请求交互中」（pi 空闲也保留）；交互请求触发通知（`pi-notification` 同通道）
- **0.0.58**：单键快捷键系统与面板键盘交互：
  - 快捷键配置 `pi-bridge.shortcuts.*`（设置面板「VS Code → 快捷键」可改，仅单键）：sessions=s / settings=, / skills=k / tours=t / noticeboard=n / fontIncrease=+ / fontDecrease=- / editInput=e
  - 聊天区非输入焦点响应；切会话不再弹 `已切换到会话` 通知；面板按钮 hover 提示追加快捷键
  - 面板打开自动聚焦（`focusPanel` + `panelShortcut` 动态同步）；面板聚焦时再按同键 `closePanel` → 隐藏并 `chat.focusInput()`；设置面板输入框不拦截
  - 输入框 Esc：被斜杠补全/右键/模型选择/命令弹层/交互提示等消费则保持；无人消费（`defaultPrevented=false`）→ `inputEl.blur()` 焦点回聊天页
  - 会话/技能/剧本面板上下键列表导航（`panel-list-nav.ts`）：初始不选中，第一次上/下选第 1 可见项；Enter 触发 click（目录展开/会话打开/技能注入或发送/新建技能/剧本播放）；`.kbd-selected` 高亮 + scrollIntoView
  - **按 E 编辑输入框**：`src/view/input-edit.ts` 注册可编辑虚拟文件系统 scheme `pi-edit`，打开 `input-N.md`；保存（FileSystemProvider.writeFile）或编辑器标题栏 ✓ 命令 `pi-bridge.editInputApply` 关闭标签并把内容替换回输入框；文件系统内存态不落盘
- **0.0.59（本轮）**：
  - 用户气泡默认背景改为色 mix：`80% --vscode-sideBar-background + 20% #ffffff`（类似输入框 86/14，但更亮一点，跟随主题）；文字用 `--vscode-foreground`；显式 `pi-bridge.style.bgUser` 仍覆盖
  - 规则配置默认值机制：`pi-bridge.style.gapRules` 的 VS Code 默认改为 `[]`；代码默认 `DEFAULT_GAP_RULES`（8 条）在 `src/view/gap-rules.ts`，空配置运行时回退；设置面板空数组显示代码默认（`src/view/code-defaults.ts` + `vscode-settings.ts`）
  - 按用户当前 VSCodium `settings.json` 同步全部 `pi-bridge.*` 配置默认值（26 项）并 `gen:settings`
  - 输入框状态栏删除「更多」按钮；状态槽位可点击/Enter 打开状态标签页并滚动定位高亮（`scrollStatusToKey`）；容量直接取 status.itemCount

## 最近结构与关键文件

- 快捷键/配置：
  - `src/bridge/shortcut-config.ts`：DEFAULT_CHAT_SHORTCUTS、normalizeSingleKey/readChatShortcutConfig/normalizeShortcutSetting、adjustMainFont、withShortcutHint
  - `webview-src/TS/chat/shortcuts.ts` + `shortcuts-rules.ts`：按配置解析动作，聊天页单键（面板/字号/编辑）；`setChatShortcutConfig`
  - `webview-src/TS/panel-shortcut.ts` + `-rules.ts`：面板关闭键 + 焦点消息/初始聚焦
  - `webview-src/TS/panel-list-nav.ts` + `-rules.ts`：列表上下选择/Enter
  - `src/view/input-edit.ts`：虚拟可编辑输入文件；`Chat.setInputText` 回填
  - `src/view/panel-shortcut-key.ts`：面板读取自身快捷键
- 用户气泡/配置：
  - `webview-src/css/bubbles.css` `.bubble.user`
  - `src/view/gap-rules.ts`：DEFAULT_GAP_RULES + parseGapRules（空→默认）；`src/view/code-defaults.ts`
  - `src/view/settings/vscode-settings.ts`：设置面板读 package.json，空数组回退代码默认
- 状态栏：`webview-src/TS/chat/ext-status.ts`、`status-board.ts`（`scrollStatusToKey`）、`noticeboard.ts`
- 面板：`src/view/{session,settings,skills,tours}/index.ts` 的 show/消息处理；`panel-switch` 互斥；输入编辑命令在 `src/app/wire-commands.ts`
- 测试：`scripts/test/` 306 项（新增 chat-shortcuts、panel-shortcut、panel-list-nav、shortcut-config、code-defaults 等）

## 不可回归的细节 / 坑

- 评论线程按钮一律放 `comments/commentThread/title`；不做自造行内 diff
- 提案持久化来源只有会话 JSONL；不另存 sidecar
- 顶部花费飘点只有 `live=true` 才飘
- grep 表格每行 `.fold-unit`，折叠提示用 `.fold-more-tr`；工作区外不显示「查找」，`isCaseSensitive` 固定 false
- `vs_pause` 外层追加说明 `.wrapper-note` 小号灰色斜体；结果 part 按 `details.wrapperText` 剥离
- bash 折叠：`.term-line/.term-out-line` 是折叠行；长行先切视觉行再各成单元
- bash 命令展示：管道不拆；`&&`/`||`/`;` 保留原操作符；不额外插入空 `.term-gap`
- heredoc：`<<'EOF'`/`<<EOF`/`<<-EOF` 都识别；头尾保留；代码块逐行上报；纯 python 头部不隐藏
- 默认渲染器错误兜底：`resultIsError===true` 整块走 default
- 通知板：失败 RPC response 是 error 通知；cache miss 是 warn 通知（`~¥`，单位按用户价目表人民币）
- 快捷键：聊天快捷仅在非输入焦点；输入框 Esc 无人消费才 blur；面板列表首次上下选第 1 项；面板关闭键与打开键同配置
- 规则配置默认值：VS Code 设置默认留空、代码常量/映射给默认值，设置面板显示代码默认
- `pi-bridge.style.tokenSummaryHoverExpand` 已废弃，用户旧 settings 里可能有，不加入 schema

## 文档地图

- 入口：`docs/HANDOFF.md`；记忆：`00-memory.md`；结构：`01-structure.md`
- 历史 02/03/04；提案 05；配置测试待办 06；飘点/展示/渲染器 07/08/09
- 前端拆分 10..16；ls/find 17；tour 18/19；通知板拆分 11

## 下一步（压缩后）

- **改造设置项目，减少配置项数目**（用户明确下一步）：规则式配置（如 `gapRules`、`debug.collapse`）方向受认可；未来可在设置面板为规则配置做结构化渲染（原生 VS Code 仍用字符串数组语法）；注意默认值由代码提供而非 VS Code 默认
- 如需新增工具渲染器：写 `tool/renderers/<tool>.ts` + 注册；明确折叠单元、错误兜底、历史重放
- 前端改动小步且先跟用户确认；不要为短期效果破坏契约；用户说“先回答/先别动”时不要改代码
