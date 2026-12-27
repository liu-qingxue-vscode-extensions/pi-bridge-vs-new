/**
 * 顶部花费增量飘点：文案格式化（纯函数）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtCostDelta } from "../../webview-src/TS/chat/format.js";

test("fmtCostDelta: 正增量带 +¥，按 fmtCost 精度格式化", () => {
    assert.equal(fmtCostDelta(0.000123), "+¥0.000123");
    assert.equal(fmtCostDelta(0.0123), "+¥0.0123");
    assert.equal(fmtCostDelta(1.234), "+¥1.23");
});

test("fmtCostDelta: 0/负数/过小增量返回 null", () => {
    assert.equal(fmtCostDelta(0), null);
    assert.equal(fmtCostDelta(-0.01), null);
    assert.equal(fmtCostDelta(0.0000001), null);
    assert.equal(fmtCostDelta(Number.NaN), null);
});
