# ls / find 渲染器（0.0.52 起）

- `webview-src/TS/chat/tool/renderers/ls.ts` 注册为 `ls` 渲染器：
  - 顶部摘要路径复用 `setFilePathMeta`（`optimizeDisplayPath`：cwd 下相对，否则绝对），隐藏通用参数区。
  - 两列布局：`ls-parse.ts` 的 `splitLsColumns` 从中间切分（左列 `ceil(n/2)`，右列剩余），`buildLsRows` 按索引配成显示行（左第 i 个 + 右第 i 个，奇数尾行右格占位）。
  - **折叠上报单位 = 一行**（`.ls-row.fold-unit`），不是单个条目；否则折叠器会按条目顺序裁掉左列/右列，前后不齐。
  - 颜色语义 `lsEntryTone`：隐藏优先（`.` 开头 → 灰 `--vscode-descriptionForeground`）> 目录（`/` 后缀 → 蓝 `--vscode-charts-blue`）> 普通文件（不染色）。
  - 空目录 `(empty directory)` 与截断/上限提示 `[500 entries limit reached...]` 归入 `.ls-note`，不画成条目；错误结果走通用结果。
- 测试：`scripts/test/ls-parse.test.ts`（解析、空目录/提示、CRLF、两列切分、行配对、色调优先级）。

## find 渲染器

- `renderers/find.ts` 复用 `ls-parse.ts` 的 `parseFindOutput` 与 `path-list-body.ts` 的两列列表/折叠行上报/颜色规则。
- 与 ls 唯一区别：摘要行在路径后追加竖线分隔的 pattern（`setFilePathMeta(bubble, path, pattern, " | ")`），如 `📄 src | **/*.ts`。
- `No files found matching pattern` 作为 `.ls-note` 提示，不当作条目；截断/上限提示同理；隐藏路径按任一路径段以 `.` 开头判灰。
