/**
 * 终端命令行拆分(多行命令 per-line 折叠单元)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    MAX_TOOL_OUTPUT_LINE_CHARS,
    commandLines,
    wrapToolOutputAnsi,
    wrapToolOutputLine,
} from "../../webview-src/TS/chat/term-lines.js";
import { parseAnsi, splitAnsiSegmentLines } from "../../webview-src/TS/chat/ansi.js";

test("commandLines: 多行/CRLF/末尾换行", () => {
    assert.deepEqual(commandLines("ls -la"), ["ls -la"]);
    assert.deepEqual(commandLines("python3 - <<'EOF'\nprint(1)\nEOF\n"), [
        "python3 - <<'EOF'",
        "print(1)",
        "EOF",
    ]);
    assert.deepEqual(commandLines("cat > a <<EOF\r\nline1\r\nEOF"), ["cat > a <<EOF", "line1", "EOF"]);
    assert.deepEqual(commandLines("a\n\nb"), ["a", "", "b"]);
    assert.deepEqual(commandLines("echo x\n\n\n"), ["echo x"], "末尾多个换行不产生空行");
});

test("wrapToolOutputLine: 前端单行上限 120，切段每段不超过上限且补 ...", () => {
    assert.equal(MAX_TOOL_OUTPUT_LINE_CHARS, 120);
    const short = "a".repeat(120);
    assert.equal(wrapToolOutputLine(short), short);
    const long = "x".repeat(300);
    const pieces = wrapToolOutputLine(long).split("\n");
    assert.ok(pieces.length >= 3);
    for (const p of pieces.slice(0, -1)) {
        assert.equal(p.length, 120);
        assert.ok(p.endsWith("..."));
    }
    assert.ok(pieces[pieces.length - 1].length <= 120);
});

test("wrapToolOutputAnsi: 超长 ANSI 行按 \n 拆成多个视觉行（折叠单位一致）", () => {
    const line = parseAnsi("\x1b[31m" + "z".repeat(250) + "\x1b[0m");
    const wrapped = wrapToolOutputAnsi(line);
    const visual = splitAnsiSegmentLines(wrapped);
    assert.ok(visual.length >= 3);
    assert.ok(visual.every((row) => row.reduce((n, seg) => n + seg.text.length, 0) <= 120));
    assert.ok(visual[0].some((seg) => seg.style.fg !== null));
});
