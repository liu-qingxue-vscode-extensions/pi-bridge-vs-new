/**
 * grep 输出解析（纯函数）：匹配行 / 上下文行 / 说明行
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGrepOutput } from "../../webview-src/TS/chat/tool/grep-parse.js";

test("parseGrepOutput: 匹配行与上下文行拆成表格行", () => {
    const raw = [
        "src/a.ts:12: const x = 1;",
        "src/a.ts-13- // 附近",
        "src/b.ts:3:  foo: bar",
    ].join("\n");
    const parsed = parseGrepOutput(raw);
    assert.deepEqual(parsed.rows, [
        { file: "src/a.ts", line: 12, text: "const x = 1;", context: false },
        { file: "src/a.ts", line: 13, text: "// 附近", context: true },
        { file: "src/b.ts", line: 3, text: " foo: bar", context: false },
    ]);
    assert.equal(parsed.notes, "");
});

test("parseGrepOutput: 空行/截断提示/无匹配归入 notes，CRLF 兼容", () => {
    const raw = "src/a.ts:1: x\r\n\r\n[100 matches limit reached]\r\n";
    const parsed = parseGrepOutput(raw);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.notes, "[100 matches limit reached]");
    assert.deepEqual(parseGrepOutput("No matches found").rows, []);
    assert.equal(parseGrepOutput("No matches found").notes, "No matches found");
});
