/** 进度板纯规则：消息摘要截断 + 滚动落点 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    formatProgressCount,
    progressScrollTarget,
    summarizeProgressText,
} from "../../webview-src/TS/chat/progress-board/rules.js";

test("进度摘要：空白折叠，超长截断加省略号，空消息占位", () => {
    assert.equal(summarizeProgressText("  第一行\n\n第二行  "), "第一行 第二行");
    assert.equal(summarizeProgressText(""), "（空消息）");
    assert.equal(summarizeProgressText("   "), "（空消息）");
    const long = "a".repeat(100);
    const out = summarizeProgressText(long, 20);
    assert.equal(out.length, 20);
    assert.ok(out.endsWith("…"));
    assert.equal(summarizeProgressText("短消息", 20), "短消息");
});

test("滚动落点：目标顶部留 pad，不能为负", () => {
    assert.equal(progressScrollTarget(500, 0), 488);
    assert.equal(progressScrollTarget(500, 200, 12), 288);
    assert.equal(progressScrollTarget(5, 0, 12), 0);
});

test("总轮次显示", () => {
    assert.equal(formatProgressCount(0), "共 0 轮");
    assert.equal(formatProgressCount(12), "共 12 轮");
    assert.equal(formatProgressCount(Number.NaN), "共 0 轮");
});
