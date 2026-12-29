/** 聊天页交互层级契约：输入区永远在消息/空会话页之上，透明层不截获鼠标 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function cssRule(css: string, selector: string): string {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `找不到规则 ${selector}`);
    const end = css.indexOf("}", start);
    return css.slice(start, end);
}

function zIndex(rule: string): number {
    const m = rule.match(/z-index:\s*(\d+)\s*;/);
    assert.ok(m, `规则缺少 z-index: ${rule.slice(0, 40)}`);
    return Number(m[1]);
}

test("空会话页只占消息区，且页面层自身不接收鼠标", () => {
    const css = readFileSync("webview-src/css/empty-page.css", "utf8");
    const page = cssRule(css, "#empty-page");
    assert.match(page, /bottom:\s*var\(--pi-input-reserve/);
    assert.doesNotMatch(page, /bottom:\s*0\s*;/);
    assert.match(page, /pointer-events:\s*none/);
    const inner = cssRule(css, ".empty-inner");
    assert.match(inner, /pointer-events:\s*auto/);
});

test("输入区层级高于消息/空会话页，且低于顶栏与滚动条", () => {
    const input = cssRule(readFileSync("webview-src/css/input.css", "utf8"), "#input-area");
    const empty = cssRule(readFileSync("webview-src/css/empty-page.css", "utf8"), "#empty-page");
    const top = cssRule(readFileSync("webview-src/css/topbar.css", "utf8"), "#top-area");
    const scrollbar = cssRule(readFileSync("webview-src/css/base.css", "utf8"), "#chat-scrollbar");
    const inputZ = zIndex(input);
    assert.ok(inputZ > zIndex(empty), "输入区必须在空会话页之上");
    assert.ok(zIndex(top) > inputZ, "顶栏展开层必须在输入区之上");
    assert.ok(zIndex(scrollbar) > inputZ, "滚动条必须在输入区之上");
});
