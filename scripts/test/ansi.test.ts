/**
 * ANSI 解析单元测试(前端 webview-src/TS/chat/ansi.ts 的纯函数)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    hasAnsi,
    parseAnsi,
    splitAnsiLines,
    stripAnsi,
} from "../../webview-src/TS/chat/ansi.js";

test("stripAnsi: 去掉颜色序列, 保留文本与换行", () => {
    const s = "\x1b[34mℹ skipped 0\x1b[39m\n\x1b[32m✔ pass 66\x1b[0m\n";
    assert.equal(hasAnsi(s), true);
    assert.equal(stripAnsi(s), "ℹ skipped 0\n✔ pass 66\n");
    assert.equal(stripAnsi("plain 文本"), "plain 文本");
    assert.equal(hasAnsi("plain 文本"), false);
});

test("stripAnsi: 非 SGR 控制序列(清行/光标/OSC 标题)都丢掉", () => {
    assert.equal(stripAnsi("\x1b[2K\x1b[?25lhi\x1b[0m"), "hi");
    assert.equal(stripAnsi("\x1b]0;窗口标题\x07ok"), "ok");
    assert.equal(stripAnsi("a\r\nb"), "a\nb");
    assert.equal(stripAnsi("进度 50%\r进度 100%"), "进度 50%进度 100%");
});

test("parseAnsi: SGR 颜色/样式与 reset", () => {
    const segs = parseAnsi("\x1b[31mred\x1b[0m normal \x1b[1;44mbold-bg\x1b[22;49m end");
    assert.equal(segs.map((s) => s.text).join(""), "red normal bold-bg end");
    const red = segs.find((s) => s.text === "red")!;
    assert.equal(red.style.fg, "#e06c75");
    const normal = segs.find((s) => s.text.startsWith(" normal"))!;
    assert.equal(normal.style.fg, null);
    const boldBg = segs.find((s) => s.text === "bold-bg")!;
    assert.equal(boldBg.style.bold, true);
    assert.equal(boldBg.style.bg, "#61afef");
    // 22 关粗体, 49 关背景
    const end = segs.find((s) => s.text === " end")!;
    assert.equal(end.style.bold, false);
    assert.equal(end.style.bg, null);
});

test("parseAnsi: 256 色 / 真彩色", () => {
    const s = "\x1b[38;5;196mX\x1b[38;2;1;2;3mY\x1b[48;5;232mZ";
    const segs = parseAnsi(s);
    assert.equal(segs.find((x) => x.text === "X")!.style.fg, "rgb(255, 0, 0)");
    assert.equal(segs.find((x) => x.text === "Y")!.style.fg, "rgb(1, 2, 3)");
    assert.equal(segs.find((x) => x.text === "Z")!.style.bg, "rgb(8, 8, 8)");
});

test("splitAnsiLines: 跨行时样式延续, 行结构正确", () => {
    const lines = splitAnsiLines("\x1b[32ma\nb\x1b[0m\nc");
    assert.equal(lines.length, 3);
    assert.equal(lines[0].map((s) => s.text).join(""), "a");
    assert.equal(lines[0][0].style.fg, "#98c379");
    assert.equal(lines[1].map((s) => s.text).join(""), "b");
    assert.equal(lines[1][0].style.fg, "#98c379", "第二行仍然继承绿色");
    assert.equal(lines[2].map((s) => s.text).join(""), "c");
    assert.equal(lines[2][0].style.fg, null);
});
