/** 面板列表键盘导航纯规则 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextNavIndex } from "../../webview-src/TS/panel-list-nav-rules.js";

test("nextNavIndex: 初始未选中按上/下都落到第 1 项", () => {
    assert.equal(nextNavIndex(3, null, "ArrowDown"), 0);
    assert.equal(nextNavIndex(3, null, "ArrowUp"), 0);
    assert.equal(nextNavIndex(0, null, "ArrowDown"), null);
});

test("nextNavIndex: 向下/向上移动到边界停住", () => {
    assert.equal(nextNavIndex(3, 0, "ArrowDown"), 1);
    assert.equal(nextNavIndex(3, 1, "ArrowUp"), 0);
    assert.equal(nextNavIndex(3, 2, "ArrowDown"), 2);
    assert.equal(nextNavIndex(3, 0, "ArrowUp"), 0);
    assert.equal(nextNavIndex(1, 0, "ArrowDown"), 0);
});
