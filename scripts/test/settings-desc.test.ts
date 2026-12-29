/** 设置描述 Markdown 渲染 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSettingDesc } from "../../webview-src/TS/settings-md.js";

test("设置描述：列表每项独立行 + 行内 code", () => {
    const html = renderSettingDesc("对象：\n- `bubbleWidth`（气泡区宽度）\n- `inputWidth`（输入框宽度）");
    assert.match(html, /<ul>/);
    assert.match(html, /<li><code>bubbleWidth<\/code>（气泡区宽度）<\/li>/);
    assert.match(html, /<li><code>inputWidth<\/code>（输入框宽度）<\/li>/);
});

test("设置描述：空串返回空，坏输入不抛错", () => {
    assert.equal(renderSettingDesc("   "), "");
    assert.match(renderSettingDesc("普通描述"), /普通描述/);
});
