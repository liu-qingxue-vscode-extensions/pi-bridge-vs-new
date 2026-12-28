# 工具渲染器注册表框架

- 目录：`webview-src/TS/chat/tool/`
  - `core.ts`：气泡骨架（外框/head/meta/tool-body）、`createToolBubble`、`showToolArgsPending`、`appendToolArgsRaw`、`fillToolBubble`、`getToolData`
  - `types.ts`：`ToolRenderer` + `ToolRenderContext`
  - `registry.ts`：`registerToolRenderer` / `getToolRenderer`（find 不到走 default）
  - `renderers/default.ts`：未注册工具的裸渲染兜底（键值对参数 + 通用文本/图片结果 + details.patch diff）
  - `renderers/read.ts` / `write.ts` / `edit.ts` / `bash.ts`：各工具独立渲染器
  - `renderers/index.ts`：内置渲染器注册表
  - 公共能力（可复用，不按工具堆 switch）：`dom-helpers.ts`（meta/refold/结果宿主/状态/命令摘要/兜底）、`file-render.ts`（代码/MD/纯文本）、`result-render.ts`（通用 parts）、`diff-render.ts`、`path-display.ts`
- 统一入口仍是 `fillToolBubble(bubble, patch)`（实时流与 snapshot 共用）；按 `bubble.dataset.tool` 查注册表，某阶段 renderer 未实现则该阶段自动回落到 defaultRenderer。
- **折叠上报约定（每个渲染器都要做）**：渲染器必须把可折叠内容切成折叠单元：
  - 普通工具：每个单元加 `.fold-unit`（如通用参数每行、grep 表格每 `<tr>`）
  - 编辑 diff：每个改动段加 `.fold-seg`
  - bash：每行加 `.term-line` / `.term-out-line`
  - 折叠器只按单元数量执行 `toolFold` 规则，不解析渲染器内部语义；新增渲染器忘记上报单元 = 该工具块无法按行收起。表格内 `applyFold` 会自动插入 `.fold-more-tr` 提示行。
- 新增工具渲染器：在 `renderers/` 写一个导出 `ToolRenderer` 的文件（可只实现 `pendingArgsLabel/renderArgs/renderResult/renderDetails` 中的需要项），在 `renderers/index.ts` 加一行 `registerToolRenderer(...)`。未注册工具自动走默认裸渲染。
- 行为保持：read 路径+范围、write 参数内容先画、edit details.patch diff（有 hasDiff 后结果不覆盖）、bash 命令行+输出+`>>>>>` 分隔、通用键值对/图片/未知 part 兜底都与重构前一致。
- 原 `webview-src/TS/chat/tool.ts` 已删除，引用改为 `./tool/index.js`。

## vs_pause 透渲染（wrapper 渲染器）

- `renderers/vs-pause.ts` 注册到 `vs_pause`：
  - 顶栏工具名改为 `<被包装工具>[<外层工具>]`（如 `🔧 vs_propose[vs_pause]`）；`bubble.dataset.tool` 仍保留外层工具名用于分派，`bubble.dataset.renderTool` 记录被包装工具用于折叠规则。
  - 参数/结果/details 都委托给被包装工具自己的 renderer（未注册则走 default 裸渲染）。
  - 外层 `vs_pause` 追加的结尾说明从结果 parts 中剥离，内部结果渲染完后以普通文本块追加（`details.wrapperText` 精确定位，旧历史用 `已通过 vs_pause 包装执行` 兜底识别）。
- 框架新增 `ToolRenderer.prepare(ctx, data)`：在渲染前读取完整 patch；wrapper 用它解析 `{tool,args}` 与 `details`。
- `ToolRenderContext` 新增 `setTitle(label)`。
- `in-pi/index.ts` 的 vs_pause `details` 新增 `wrapperText`（成功时字符串，失败 null），便于前端剥离外层说明。

## grep 渲染器

- `renderers/grep.ts`：
  - 顶部摘要行显示搜索路径（`args.path`，省略为 `.`），走 `optimizeDisplayPath`（cwd 下相对，否则绝对），隐藏通用参数区。
  - 结果解析为两列表格：第一列按钮显示原生 `文件:行号:`（`grep-parse.ts` 解析匹配行 `file:line: text` 与上下文行 `file-line- text`），第二列内容 `white-space: pre`，外层 `.grep-table-wrap` 横向滚动；第一列 sticky 保留。
  - 每个 `<tr>` 标 `.fold-unit` 上报一行，折叠规则按 grep/`*` 裁头尾并显示 `.fold-more-tr` 提示行。
  - 顶栏动作 `查找`（仅在搜索目标位于工作区内时显示）：点击发 `grepFindInFiles`，宿主 `src/view/chat/grep-search.ts` 把 pattern/path/glob/literal 映射成 `workbench.action.findInFiles` 参数（`query/isRegex/isCaseSensitive/filesToInclude/filesToExclude/useExcludeSettingsAndIgnoreFiles/triggerSearch`；`isCaseSensitive` 固定 false 不区分大小写，VS Code 里 true 才是区分）；目录/单文件模式对齐，工作区外不显示按钮且宿主也会忽略；多根工作区按 `./<folder>/...` 或绝对路径限定；`!glob` 转 filesToExclude；`context/limit` 不映射（VS Code 无对应参数）。
  - 前端通过宿主推送的 `workspaceRoots` 消息 + `display-optimizer.isPathInsideWorkspace` 决定按钮是否存在。
  - 第一列按钮点击 → 前端发 `openFileAtLine { file, line, base, cwd }`；宿主 `editor-open.openFileAtLine` 解析真实文件（base 是文件时直接打开该文件，目录时 join）并 `showTextDocument` + `revealRange` 跳到行首。
  - 错误结果走通用结果；无匹配行/只有 notes 时保留原文（如 No matches found）；带 notes 时表格后显示 `.grep-note`。
- 新增 `grep-parse.test.ts`；测试 256 项（255 通过，1 项本地模型不可达跳过）。

## 工具调用错误 → 默认渲染器兜底 + 默认参数紧凑展示

- `fillToolBubble` 匹配渲染器前判断：`data.resultIsError === true` 时整块直接用 `defaultRenderer`（不区分参数错/执行错）；同时恢复被专用渲染器隐藏的 `.tool-call`、清掉旧摘要/特殊按钮与 wrapper `renderTool`，参数和结果都按默认渲染器重画。
- 默认渲染器参数区：
  - 顶层字段各自一个折叠单元 `.fold-unit`，字段间加淡分割线；
  - 嵌套对象递归紧凑展示，列表只显示第一个元素，后续显示 `...`；
  - 任意字符串超过 12 个字符截断显示 `...`；
  - 所有 `...` 用原生 `title` 悬停显示完整内容（列表显示完整 JSON，字符串显示完整原文）；
  - 纯规则在 `webview-src/TS/chat/tool/default-format.ts`，测试见 `scripts/test/default-format.test.ts`。

- `vs_pause` 外层追加说明（`.wrapper-note`）样式：小号（0.846rem）、灰色（descriptionForeground）、斜体。

## 工具输出单行显示上限（0.0.55 起）

- `term-lines.ts` 的 `MAX_TOOL_OUTPUT_LINE_CHARS` 从 400 调到 **120**（纯前端显示，不改工具行为/输出）。
- 长行切段产生的 **每个视觉行** 都单独作为折叠行单位（bash 每个 `.term-out-line` 可视化一行；通用文本/ANSI 同样按切段后行数折叠），避免“看起来换行了但折叠单位还是旧的一条”导致收缩失败。
- 测试见 `scripts/test/term-lines.test.ts`。

## bash 命令逐句换行展示（0.0.55 起）

- 宿主 `cmd-summary.ts` 用 bash-parser 的 `insertLOC` 取 AST 节点源码区间：`&&` / `||` 拆行并把操作符留在上一行末尾；**管道 `|` 保持同一行**（`ls | grep foo`）；**分号 `;`** 拆行展示但保留分号在上一行末尾（不删符号、不额外加空行，折叠行数一致）；复杂复合语句和 heredoc/解析失败保留原始换行。
- 通过 `cmdSummary` 新增 `commandLines?: string[]` 下发；前端 `cmdLinesCache` 缓存并补填，`bashRenderer.prepare` 读取后用每句一行 `.term-line` 渲染（逐句折叠单元）。
- 测试见 `scripts/test/cmd-summary.test.ts`（`extractCommandLines` / `pushCmdSummaries`）。

## bash 内嵌 Python heredoc 代码块（0.0.55 起）

- `webview-src/TS/chat/bash-heredoc.ts` 识别通用 heredoc `<<'DELIM'`（含 `<<-`/`<<DELIM`）：**头和尾都保留展示**；头部前置的 `&&`/`||`/`;` 拆行并保留操作符；正文渲染为内嵌 `.term-code-block`（行号、shiki 高亮，行距 **1.2**）；**每行正文是一个 `.term-line.term-code-line` 折叠单元**（可按行裁头尾）。语言按 python 命令 / `>` 目标扩展名推断（如 `cat > a.ts` → typescript），兜底 plain text。
- 非 Python heredoc / 缺少结束符时退回原始行渲染；尾部命令保留。
- 测试见 `scripts/test/bash-heredoc.test.ts`。
