/**
 * view/editor-snippet - 编辑器右键注入片段的纯格式化（不依赖 vscode）
 */
export interface EditorSnippetInput {
    /** 展示用路径（工作区相对路径 / 临时文件标题） */
    file: string;
    languageId: string;
    /** 1-based 起始行 */
    startLine: number;
    /** 1-based 结束行 */
    endLine: number;
    text: string;
}

/** 按文本里最长反引号串选足够长的围栏，避免代码里的 ``` 截断代码块 */
function fenceFor(text: string): string {
    let run = 0;
    let max = 0;
    for (const ch of text) {
        if (ch === "`") {
            run++;
            if (run > max) max = run;
        } else {
            run = 0;
        }
    }
    return "`".repeat(Math.max(3, max + 1));
}

/** 纯格式化：路径 + 行范围 + Markdown 代码块 */
export function formatEditorSnippet(input: EditorSnippetInput): string {
    const range =
        input.startLine === input.endLine
            ? `第 ${input.startLine} 行`
            : `第 ${input.startLine}-${input.endLine} 行`;
    const lang = input.languageId && input.languageId !== "plaintext" ? input.languageId : "";
    const fence = fenceFor(input.text);
    return `\`${input.file}\` ${range}：\n${fence}${lang}\n${input.text}\n${fence}`;
}
