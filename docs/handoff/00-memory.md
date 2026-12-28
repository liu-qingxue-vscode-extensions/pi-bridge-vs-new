# 记忆记录（压缩前快照 · 0.0.56）

> 给下一次压缩/接手的“脑子”；项目细节按需翻 `docs/handoff/01..19`。

## 当前状态

- 仓库：`/home/liuqingxue/Projects/pi-bridge-vs-new`
- 最新提交：`0.0.56`（本轮，待用户提交）；上一提交 `8816e8c 0.0.55`
- 工作区：本轮文档/代码改动待提交
- 测试：**284 项全通过**
- 编辑器：**codium**；`npm run pack` 后必须**完全退出重开**，只 reload 不生效
- 提交约定：用户自己 commit；我给提交词，**提交词必须以版本号开头**（`0.0.56:`），高频小步提交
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
- 不要 grep 直接扫 codium 21MB 单行 `workbench.desktop.main.js`（用 Python 切片）
- 语音转写：「绘画」= 会话；互斥类型里的「插画」= 插话；「顿号」常指分号 `;`；「双按符号」= `&&`

## 里程碑（0.0.51 → 0.0.56）

- **0.0.51**：记忆快照/HANDOFF 分卷同步
- **0.0.52**：`ls` / `find` 两列路径渲染（从中间切分、按显示行 `.ls-row.fold-unit` 上报折叠、隐藏灰/目录蓝/文件默认；find 路径后 ` | PATTERN`）；`vs_propose` 工具描述明确仅适用场景（用户要求审核/慢而精协作/学习），不作为默认修改方式
- **0.0.53**：`fillToolBubble` 前置 `resultIsError`：工具调用失败整块回退默认渲染器；默认参数 JSON 多行缩进、顶层字段折叠单元 + 淡分割线、列表只显示首项+`...`、长串 >12 字符截断+原生 title
- **0.0.54**：剧本系列渲染：
  - `vs_tour_create` / `vs_tour_edit` 共用 `tour-tool.ts` 卡片（默认收起、可展开、播放/删除按钮、懒置灰/未找到/已删除）；`vs_tour_edit` details=outline
  - create/edit 新增 `play?: boolean`（默认 false）成功后立即播放；删除 `vs_tour_play`
  - `vs_tour_list` 空态 `.wrapper-note` 小字、有内容显示满宽左对齐「剧本面板」按钮；`vs_tour_delete` 名字红色删除线 + 下方小字提示
  - 剧本面板默认全部收起（`expanded` 集合）；`vs_pause` 结尾说明小号灰斜体
- **0.0.55**：前端输出/ bash 渲染大整理：
  - 输出单行上限 400→120；视觉行与折叠单元一致（bash `.term-out-line`/通用文本/ANSI）
  - bash 用 AST（bash-parser `insertLOC`）逐句拆行：`&&`/`||` 保留操作符在上一行；**管道 `|` 同一行**；分号拆行但保留 `;`；不额外加空行；复杂语句/解析失败保留原始换行
  - Python/通用 heredoc 内嵌代码块：**头和尾都保留**，头部前置 `&&`/`||`/`;` 拆行；按目标扩展名/命令推断语言；正文每行 `.term-line.term-code-line` 折叠单元；行距 1.2；行号 + shiki 高亮
  - 通知板：新通知自动弹下时/展开时滚到最底部（含 transitionend/rAF）
- **0.0.56（本轮）**：
  - `response.success === false` → 通知板一条 `error` 通知 `命令 <command> 失败：<error>`（`createNoticePatch`）
  - RPC 无现成 cache miss 事件：新增 `src/bridge/cache-miss.ts` 复刻 pi TUI `detectCacheMiss`（噪声下限 1024，通知阈值 >=20000 tokens 或 >=$0.1，model switch / idle>=5m 标签），在 `wire-pi-events` 的 `message_end`/`entry_appended` 检测并推 `warn` 通知
  - bash heredoc 识别从仅 Python 扩展为**通用 `<<'DELIM'`**（`cat > xxx.ts <<'EOF'` 等），头和尾保留展示

## 最近结构与关键文件

- 前端：`webview-src/TS/chat/`
  - `protocol/`：rules/state/replay/patch/host-config/host-chat；`cmdCache`/`cmdLinesCache` 存 bash 命令摘要与逐句展示行
  - `tool/`：core/registry；renderers：`read/write/edit/bash/grep/ls/find/default/vs-pause/vs-tour-{create,edit,list,delete}`；共享 `tour-tool.ts`、`path-list-body.ts`、`bash-heredoc.ts`、`tour-create-parse.ts`、`default-format.ts`
  - `noticeboard/`：rules/items/panel/gestures；`panel.ts` 负责滚动到底
- 宿主：
  - `src/bridge/cmd-summary.ts`：bash-parser AST 提取命令名 + `insertLOC` 逐句展示行（heredoc 走原行，前端拆头）
  - `src/bridge/format-backend.ts`：`createNoticePatch`、failed response→error notice
  - `src/bridge/cache-miss.ts`：CacheMissTracker / cacheMissNoticeText；`wire-pi-events.ts` 接线
  - `src/in-pi/tour-tools.ts`：4 个剧本工具（list/create/edit/delete），create/edit `play` 参数
- 测试：`scripts/test/`（284 项）：新增 `cache-miss`、`bash-heredoc`、`default-format`、`ls-parse`、`tour-create-parse`、`tour-tools`、`term-lines` 扩展等

## 不可回归的细节 / 坑

- 评论线程按钮一律放 `comments/commentThread/title`；不做自造行内 diff
- 提案持久化来源只有会话 JSONL；不另存 sidecar
- 顶部花费飘点只有 `live=true` 才飘
- grep 表格每行 `.fold-unit`，折叠提示用 `.fold-more-tr`；工作区外不显示「查找」，`isCaseSensitive` 固定 false
- `vs_pause` 外层追加说明 `.wrapper-note` 小号灰色斜体；结果 part 按 `details.wrapperText` 剥离
- bash 折叠：`.term-line/.term-out-line` 是折叠行；长行先切视觉行再各成单元
- bash 命令展示：管道不拆；`&&`/`||`/`;` 保留原操作符；不额外插入空 `.term-gap`（曾导致折叠后多空白，已删除）
- heredoc：`<<'EOF'`/`<<EOF`/`<<-EOF` 都识别；头尾保留；代码块逐行上报；纯 python 头部不再隐藏（旧行为已反转）
- 默认渲染器错误兜底：`resultIsError===true` 时整块走 default；default 顶层字段折叠单元 + 淡分割线 + JSON 多行/紧凑截断
- 通知板：失败 RPC response 是 error 通知；cache miss 是 warn 通知（`detectCacheMiss` 阈值 1024/20000/$0.1）

## 文档地图

- 入口：`docs/HANDOFF.md`；记忆：`00-memory.md`；结构：`01-structure.md`
- 历史 02/03/04；提案 05；配置测试待办 06；飘点/展示/渲染器 07/08/09
- 前端拆分 10..16；ls/find 17；tour 18/19；通知板拆分 11

## 下一步 / 注意

- 当前无进行中的强制任务；后续按需继续工具渲染/交互
- 若加新渲染器：写 `tool/renderers/<tool>.ts` + 注册；明确折叠单元粒度 + 错误兜底 + 历史/回放（snapshot/cmdCache）
- 前端改动继续小步、先看效果；不要为短期效果破坏契约；用户说“先回答/先别动”时不要改代码
