# Markdown 拆分（第五阶段）

- `webview-src/TS/chat/markdown.ts`（478 行）拆成目录：
  - `markdown/rules.ts`：纯规则（`splitBlocks`、`hasFootnoteDefinition`）
  - `markdown/stream.ts`：流式块缓存、尾块增量渲染、整段渲染（`appendMarkdown` / `finishMarkdown` / `renderMarkdown`）
  - `markdown/highlight.ts`：代码高亮调度与主题变更（`setHighlightTheme` / `scheduleHighlight`）
  - `markdown/mermaid.ts`：Mermaid 按需加载与串行渲染（`scheduleMermaid`）
  - `markdown/events.ts`：事件委托（mermaid 源码/渲染切换、复制代码按钮）
  - `markdown.ts`：对外入口（保留原导出名，行为不变）
- 原注释约定转成 `scripts/test/markdown-rules.test.ts`：
  - 行尾换行不产生假空行；空行才切块
  - ``` / ~~~ 围栏代码块内空行不切块
  - 尾块未闭合时保持在 tail（列表/表格流式不误判）
  - 脚注定义 `[^x]:` 才进入整段渲染；只有引用不算
- 这是最后一个超过 400 行的前端文件；测试 245 项（244 通过，1 项本地模型不可达跳过）。
