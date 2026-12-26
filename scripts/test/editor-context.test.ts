/**
 * 编辑器右键注入片段格式化测试
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatEditorSnippet } from "../../src/view/editor-snippet.js";

test("formatEditorSnippet: 单行/多行 + 路径 + 语言代码块", () => {
    const one = formatEditorSnippet({
        file: "src/a.ts",
        languageId: "typescript",
        startLine: 5,
        endLine: 5,
        text: "const a = 1;",
    });
    assert.equal(one, "`src/a.ts` 第 5 行：\n```typescript\nconst a = 1;\n```");

    const multi = formatEditorSnippet({
        file: "src/b.py",
        languageId: "python",
        startLine: 2,
        endLine: 4,
        text: "a = 1\nb = 2\nc = 3",
    });
    assert.equal(multi, "`src/b.py` 第 2-4 行：\n```python\na = 1\nb = 2\nc = 3\n```");
});

test("formatEditorSnippet: 内容含反引号时自动加长围栏；plaintext 不带语言", () => {
    const s = formatEditorSnippet({
        file: "README.md",
        languageId: "plaintext",
        startLine: 1,
        endLine: 2,
        text: "```js\nx\n```",
    });
    assert.ok(s.startsWith("`README.md` 第 1-2 行：\n````\n"), s);
    assert.ok(s.endsWith("\n````"), s);
});
