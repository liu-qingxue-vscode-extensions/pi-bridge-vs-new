/**
 * ls 输出解析与两列/色调纯规则单测
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    buildLsRows,
    lsEntryTone,
    parseFindOutput,
    parseLsOutput,
    splitLsColumns,
} from "../../webview-src/TS/chat/tool/ls-parse.js";

test("parseLsOutput: 目录 / 隐藏 / 普通文件解析", () => {
    const parsed = parseLsOutput("src/\n.hidden\nREADME.md\n.env/\n.gitignore\n");
    assert.deepEqual(parsed.entries, [
        { name: "src/", isDir: true, hidden: false },
        { name: ".hidden", isDir: false, hidden: true },
        { name: "README.md", isDir: false, hidden: false },
        { name: ".env/", isDir: true, hidden: true },
        { name: ".gitignore", isDir: false, hidden: true },
    ]);
    assert.equal(parsed.notes, "");
});

test("parseLsOutput: 空目录 sentinel 与截断提示归入 notes", () => {
    assert.deepEqual(parseLsOutput("(empty directory)\n"), {
        entries: [],
        notes: "(empty directory)",
    });
    const truncated = parseLsOutput("a.txt\nb/\n\n[500 entries limit reached. Use limit=1000 for more]\n");
    assert.equal(truncated.entries.length, 2);
    assert.equal(truncated.notes, "[500 entries limit reached. Use limit=1000 for more]");
    assert.deepEqual(parseLsOutput(""), { entries: [], notes: "" });
});

test("parseLsOutput: CRLF 兼容", () => {
    const parsed = parseLsOutput("a\r\nb/\r\n");
    assert.deepEqual(parsed.entries.map((e) => e.name), ["a", "b/"]);
});

test("splitLsColumns: 从中间切分（奇偶/空/单条）", () => {
    assert.deepEqual(splitLsColumns([1, 2, 3, 4, 5]), { left: [1, 2, 3], right: [4, 5] });
    assert.deepEqual(splitLsColumns([1, 2, 3, 4]), { left: [1, 2], right: [3, 4] });
    assert.deepEqual(splitLsColumns([1]), { left: [1], right: [] });
    assert.deepEqual(splitLsColumns([]), { left: [], right: [] });
});

test("buildLsRows: 折叠行 = 左列与右列配对（奇数行右侧 null）", () => {
    const entries = ["a", "b", "c", "d", "e"].map((name) => ({ name, isDir: false, hidden: false }));
    const rows = buildLsRows(entries);
    assert.deepEqual(rows.map((r) => [r.left.name, r.right?.name ?? null]), [
        ["a", "d"],
        ["b", "e"],
        ["c", null],
    ]);
    assert.deepEqual(buildLsRows([]), []);
});

test("parseFindOutput: 嵌套路径 / 目录后缀 / 隐藏段 / 无结果 sentinel", () => {
    const parsed = parseFindOutput("src/view/\nsrc/view/chat/a.ts\nsrc/.hidden/x.ts\n\n[1000 results limit reached]\n");
    assert.deepEqual(parsed.entries, [
        { name: "src/view/", isDir: true, hidden: false },
        { name: "src/view/chat/a.ts", isDir: false, hidden: false },
        { name: "src/.hidden/x.ts", isDir: false, hidden: true },
    ]);
    assert.equal(parsed.notes, "[1000 results limit reached]");
    assert.deepEqual(parseFindOutput("No files found matching pattern"), {
        entries: [],
        notes: "No files found matching pattern",
    });
});

test("lsEntryTone: 隐藏(灰)优先，其次目录(蓝)，文件默认", () => {
    assert.equal(lsEntryTone({ name: ".git/", isDir: true, hidden: true }), "hidden");
    assert.equal(lsEntryTone({ name: "src/", isDir: true, hidden: false }), "dir");
    assert.equal(lsEntryTone({ name: "a.ts", isDir: false, hidden: false }), "file");
    assert.equal(lsEntryTone({ name: ".env", isDir: false, hidden: true }), "hidden");
});
