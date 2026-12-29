/** 空会话页布局回归：浮层不能盖住底部输入区，否则输入框无法点击聚焦 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("empty-page 浮层底边让出输入区", () => {
    const css = readFileSync("webview-src/css/empty-page.css", "utf8");
    const block = css.slice(css.indexOf("#empty-page {"), css.indexOf("}", css.indexOf("#empty-page {")));
    assert.match(block, /bottom:\s*var\(--pi-input-reserve/);
    assert.doesNotMatch(block, /bottom:\s*0\s*;/);
});
