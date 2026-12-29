# 记忆记录（压缩前快照 · 0.0.65）

> 给下一次压缩/接手的“脑子”；项目细节按需翻 `docs/handoff/01..19`。

## 当前状态

- 仓库：`/home/liuqingxue/Projects/pi-bridge-vs-new`
- 最新提交：`bc4cb78 0.0.65`（输入框提示动态快捷键 + in-pi 注入锁工具清单实装）；上一提交 `72e0ab8 0.0.64`
- 工作区：0.0.65 后文档快照改动待提交（代码已提交且已 pack）
- 测试：**344 项全通过**
- 编辑器：**codium**；`npm run pack` 后必须**完全退出重开**，只 reload 不生效
- 提交约定：用户自己 commit；我给提交词，**提交词必须以版本号开头**（`0.0.65:`），高频小步提交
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

## 里程碑（0.0.60 → 0.0.65）

- **0.0.60**：通用规则配置框架 `src/view/rule-config.ts` + 设置面板规则表格：
  - 有限对象、对象唯一、分层优先级 用户配置 > 代码默认 > 内置兜底；值类型 `number`/`key`；bad 收集；`withRuleValue`
  - 字号合并 `pi-bridge.font.rules`（默认 []，代码默认 main:1 input:2 notice:-1 settings:3 tool:1 code:3）；间距 `gapRules` 接入同框架
  - 快捷键合并 `pi-bridge.shortcuts.rules`（默认 []，代码默认 8 项）
  - 设置面板 `kind:"rules"` 表格：对象下拉互斥、非法值回退、单键捕获+重复键退回、表尾添加；规则类设置悬停不高亮
  - 设置分类标题去 `pi-bridge:` 前缀；规则对象显示语言局部变量 `RULE_LABEL_LANG="en"`（英文 id，中文 label/description 保留待多语言）
- **0.0.61**：视觉配置规则化 + 分类整理 + Markdown 描述：
  - 新 6 套规则配置：`widthRules` / `heightRules` / `spacingRules` / `paddingRules` / `radiusRules` / `colorRules`
  - 框架支持 `css`/`color` 值类型、对象级 `unit`/`min`/`max`；颜色留空表示跟随主题（`bashBg` 默认 #000000 可显式清空）
  - 新分类：宽度/高度/间距/内边距/圆角/颜色；`sessionTitleWidth` 并入 widthRules，`settingsPanelPadX` 移入内边距；删除空分类顶栏与按钮行/面板:设置
  - 气泡子分类合并为单一「气泡」；交互改名「交互面板」；对象类分类在前、属性类在后
  - 设置面板把属性类嵌套到「样式」父分类；描述走 `settings-md.ts` 的 marked Markdown 渲染；英文配置源 `.s-source` 小字体灰色斜体
- **0.0.62**：下拉板新增「轮次」标签（第三 tab；Tab 循环包含）：
  - 内容为当前 DOM 中每一轮 `.bubble-wrap.user` 消息（编号、空白折叠、80 字截断、可滚动、悬停高亮、去分割线、隐藏滚动条、紧凑高度）
  - 操作行：左侧锁定按钮 +「点击后收起」复选框（不再右对齐），右侧纯文本「共 N 轮」
  - 点击条目平滑滚动到对应用户气泡；配置分类「下拉板:轮次」→ `pi-bridge.progressBoard.closeOnJump`（默认 true，锁定展开时尊重 pin 不收起）；高度按 tab 持久化
- **0.0.63**：空会话页：
  - 消息区为空（新建会话/首次进入/pi 未启动）显示；无卡片边框底色，居中排版
  - 固定快捷键映射表（动作+当前按键，最多 12 行超出显示还有 N 项）；点击打开设置面板并定位到 `pi-bridge.shortcuts.rules` 对应行
  - 轮换设置提示（来自 package.json + pi settings 描述首段纯文本，5s 轮换，排除快捷键配置），整块可点击跳转对应设置项
  - 设置面板通用 `settingsTarget` 跳转：自动展开父级分类、滚动定位并短暂高亮字段或规则行；消息 `openSettingsAt`
- **0.0.64**：快捷键支持已配置自由按钮：
  - 自由按钮有稳定 `CmdItem.id`；递归 `commands.buttons` 拍平（跳过 group 收纳器本身，包含 children 按钮）；快捷键动态对象标识 `cmd.<id>`
  - `ChatShortcutConfig.freeButtons: Record<buttonId,key>`；`shortcutRuleSchemaFor(buttons)` 动态 schema；设置面板规则表下拉/空会话页映射表包含自由按钮
  - 按键匹配 freeButtons → 发 `commandRun`；`commands.buttons` 变更时重新推 chatShortcuts；自由按钮快捷键也参与单键唯一性
- **0.0.65**：
  - 输入框 placeholder：`Enter 发送，Shift+Enter 换行；焦点在 chat 时，<editInput键> 键打开编辑器`（动态随快捷键配置；锁定态恢复也保留最新）
  - in-pi 注入锁弹窗改具体内容：`src/in-pi/tool-meta.ts` 是工具 meta 唯一真相（name/label/description），`index.ts`/`tour-tools.ts` 注册时直接展开；宿主 `inPiGate` 推送 `inPiToolInfos()`；锁弹窗竖向紧凑列出 6 个工具（工具名 + 原始描述首句摘要，悬停完整描述）；替换暂定文案

## 最近结构与关键文件

- 规则配置框架：
  - `src/view/rule-config.ts`：有限对象/分层/值类型 number|key|css|color、对象级 unit/min/max、`displayLabel`、`RULE_LABEL_LANG`、`normalizeRuleKeyValue`、`withRuleValue`
  - `src/view/rule-configs.ts`：配置 key → schema 注册表 + `ruleSchemaFor(key, shortcutButtons?)`
  - `src/view/code-defaults.ts`：由注册表派生代码默认值（设置面板空数组回退展示）
  - `src/view/{font-rules,gap-rules,style-rules}.ts`；`src/bridge/shortcut-config.ts`
  - `src/view/style-config.ts`：styleRuleVars 注入 CSS 变量 + progress close var + 旧未规则化单项
  - `pub-type/backend-setting-msg.d.ts`：FieldView kind 加 `"rules"`、`ruleValueKind`、options 可带 unit/min/max
- 设置面板：
  - `webview-src/TS/settings-rules.ts` + `settings-rules-rules.ts`：规则表格、互斥、值校验、key 捕获、CSS/颜色输入
  - `webview-src/TS/settings-md.ts` + `css/settings-desc.css`：Markdown 描述渲染、`.s-source`、`settings-target` 高亮
  - `webview-src/settings.ts`：处理 `settingsTarget` 展开父分类+滚动高亮；`src/view/settings/{index,post,vscode-settings}.ts`；`src/main.ts` `openSettingsAt` wiring
- 轮次板：
  - `webview-src/TS/chat/progress-board.ts` + `progress-board/rules.ts`；`noticeboard/rules.ts`/`panel.ts`/`gestures.ts` 扩展 progress tab 与高度；`chat.html` 第 3 tab
- 空会话页：
  - `webview-src/TS/chat/empty-page.ts` + `empty-page/rules.ts`；`src/view/empty-tips.ts`；`css/empty-page.css`
  - `ChatShortcutConfig.freeButtons`；`src/bridge/shortcut-config.ts` flattenConfiguredButtons/freeButtonShortcutId/shortcutRuleSchemaFor
- in-pi：
  - `src/in-pi/tool-meta.ts`（唯一工具元数据）；`src/in-pi/{index,tour-tools}.ts` 展开 meta；`webview-src/TS/chat/inpi-lock.ts` 渲染 tools
- 测试：`scripts/test/` 344 项（新增 rule-config、font-rules、style-rules、settings-rules、progress-board-rules、empty-page-rules、empty-tips、inpi-tools 等）

## 不可回归的细节 / 坑

- 评论线程按钮一律放 `comments/commentThread/title`；不做自造行内 diff；提案持久化只有会话 JSONL
- 顶部花费飘点只有 `live=true` 才飘；grep 折叠 `.fold-unit`/`.fold-more-tr`
- bash：管道不拆；`&&`/`||`/`;` 保留操作符；heredoc 头尾保留+逐行上报；默认渲染器 `resultIsError===true` 整块回退
- 通知板：失败 response error、cache miss warn；轮次板条目扫描 `.bubble-wrap.user`，点击跳转需考虑 topArea 高度；`progressCloseOnJump` 默认 true，pin 锁定时不自动收
- 快捷键：聊天快捷仅在非输入焦点；`editInput` placeholder 动态更新时若 prompt gate 锁定写 `dataset.lockedPlaceholder`；自由按钮对象 id `cmd.<按钮id>`（不能带冒号）；内置动作优先于自由按钮
- 规则配置：VS Code 设置默认 `[]`；空配置回退代码默认；设置面板空数组展示代码默认；颜色允许空值表示跟随主题；规则对象 en 模式显示 `displayLabel ?? id`；中文 label 保留
- 设置分类：package.json 仍是扁平 22 个分类（VS Code 原生不支持嵌套），设置面板在 `readVscodeConfigGroups` 中把 字号/宽度/高度/间距/内边距/圆角/颜色 嵌套进「样式」；旧分类顶栏与按钮行、面板:设置已删；气泡子分类已合并
- in-pi 工具描述唯一真相在 `src/in-pi/tool-meta.ts`，不要在别处另写一份；锁弹窗摘要从原始 description 首句派生
- 自由按钮配置默认值在 package.json（用户当前配置同步的 mode 组 + standard/full/read 3 个按钮）

## 文档地图

- 入口：`docs/HANDOFF.md`；记忆：`00-memory.md`；结构：`01-structure.md`
- 历史 02/03/04；提案 05；配置测试待办 06；飘点/展示/渲染器 07/08/09
- 前端拆分 10..16；ls/find 17；tour 18/19；通知板拆分 11

## 下一步 / 注意

- 当前任务链已完成，无强进行中任务；后续可能继续收敛设置或扩展空会话/轮次/快捷键功能
- 新增工具渲染器仍走 `tool/renderers/<tool>.ts` + 注册；明确折叠单元/错误兜底/历史重放
- 前端改动小步、先确认；用户说“先回答/先别动”时不要改代码
