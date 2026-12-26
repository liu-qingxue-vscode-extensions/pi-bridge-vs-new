/**
 * view/editor-context - 编辑器右键「注入到输入框」：从活动编辑器取行范围
 */
import * as vscode from "vscode";
import { formatEditorSnippet } from "./editor-snippet.js";

/**
 * 从活动编辑器取「选中行（没有选区则当前行）」生成可注入的 Markdown 片段。
 * 行范围按整行取：选到下一行行首时自动收掉那一行空尾。
 */
export function buildEditorSnippet(editor: vscode.TextEditor): string {
    const doc = editor.document;
    const sel = editor.selection;
    let start = sel.start.line;
    let end = sel.end.line;
    if (!sel.isEmpty && sel.end.character === 0 && end > start) end -= 1;
    if (sel.isEmpty) start = end = sel.active.line;

    const endLineObj = doc.lineAt(end);
    const text = doc.getText(new vscode.Range(start, 0, end, endLineObj.range.end.character));
    const file = doc.isUntitled ? doc.fileName : vscode.workspace.asRelativePath(doc.uri, false);
    return formatEditorSnippet({
        file,
        languageId: doc.languageId,
        startLine: start + 1,
        endLine: end + 1,
        text,
    });
}
