/**
 * markdown.ts - 正文 Markdown 渲染对外入口(B29)
 *
 * 实现拆分：
 *   · markdown/rules.ts    流式切块纯规则（围栏/空行/脚注）
 *   · markdown/stream.ts   流式块缓存 + 尾块增量渲染 + 整段渲染
 *   · markdown/highlight.ts 代码高亮调度
 *   · markdown/mermaid.ts  Mermaid 按需加载 + 串行渲染
 *   · markdown/events.ts   事件委托（mermaid 切换 / 复制代码）
 */
export { appendMarkdown, finishMarkdown, getMarkdownRaw, renderMarkdown } from "./markdown/stream.js";
export { setHighlightTheme, scheduleHighlight } from "./markdown/highlight.js";
export { scheduleMermaid } from "./markdown/mermaid.js";
export { setupMarkdown } from "./markdown/events.js";
