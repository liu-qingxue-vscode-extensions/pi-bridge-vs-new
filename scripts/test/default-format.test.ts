/**
 * 默认渲染器参数紧凑展示纯规则
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    ARG_STRING_MAX,
    fullJsonText,
    previewList,
    truncateArgString,
} from "../../webview-src/TS/chat/tool/default-format.js";

test("truncateArgString: 阈值 12 字符，超出截断且保留完整内容", () => {
    assert.equal(ARG_STRING_MAX, 12);
    const exact = truncateArgString("123456789012");
    assert.deepEqual(exact, { text: "123456789012", truncated: false, full: "123456789012" });
    const over = truncateArgString("1234567890123");
    assert.deepEqual(over, { text: "123456789012", truncated: true, full: "1234567890123" });
    // 按字符而非 UTF-16 code unit 计数
    const emoji = truncateArgString("😀".repeat(12));
    assert.equal(emoji.truncated, false);
    assert.equal(truncateArgString("😀".repeat(13)).truncated, true);
});

test("previewList: 只展示第一个，后续折叠为省略号", () => {
    assert.deepEqual(previewList([]), { first: undefined, restCount: 0, truncated: false });
    assert.deepEqual(previewList(["a"]), { first: "a", restCount: 0, truncated: false });
    assert.deepEqual(previewList(["a", "b", "c"]), { first: "a", restCount: 2, truncated: true });
});

test("fullJsonText: 生成省略号 title 的完整内容", () => {
    assert.equal(fullJsonText(["a", "b"]), JSON.stringify(["a", "b"], null, 2));
    assert.equal(fullJsonText("x"), JSON.stringify("x", null, 2));
});
