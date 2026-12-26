/**
 * 输入框自适应高度/滚动边界（纯函数）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeInputHeight } from "../../webview-src/TS/chat/format.js";

test("computeInputHeight: 夹在最小/最大高度之间", () => {
    assert.equal(computeInputHeight(10, 40, 200), 40, "不足最小行数 → 取最小");
    assert.equal(computeInputHeight(120, 40, 200), 120, "中间值 → 内容高度");
    assert.equal(computeInputHeight(500, 40, 200), 200, "超过最大行数 → 取最大");
    assert.equal(computeInputHeight(120, 250, 100), 250, "min > max 时保证至少 min 高");
});
