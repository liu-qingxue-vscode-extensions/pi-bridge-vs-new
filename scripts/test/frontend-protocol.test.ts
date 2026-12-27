/**
 * 前端协议规则单测：
 * 把之前 apply.ts 里靠注释/注解约定的行为固定成测试，防止重构回归。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    appendInputText,
    decideReplay,
    isUserStartBubble,
    rememberCmdSummary,
    replayStyleKey,
    shouldFinalizeSnapshot,
} from "../../webview-src/TS/chat/protocol/rules.js";

test("decideReplay: 无快照跳过 / 流式中延后 / 空闲请求最新快照", () => {
    assert.equal(decideReplay(false, false), "skip");
    assert.equal(decideReplay(false, true), "skip");
    assert.equal(decideReplay(true, true), "defer");
    assert.equal(decideReplay(true, false), "request");
});

test("replayStyleKey: 纯实时 styleVars 变化不触发重画，结构项变化才触发且与顺序无关", () => {
    const base = {
        "--pi-status-items": "4",
        "--pi-status-blacklist": "[]",
        "--pi-hover-expand": "[]",
        "--pi-font-size": "13px",
        "--pi-tool-fold": "bash:1:0",
    };
    const liveChanged = { ...base, "--pi-status-items": "8", "--pi-hover-expand": '["tool"]' };
    assert.equal(replayStyleKey(liveChanged), replayStyleKey(base));

    const structural = { ...base, "--pi-tool-fold": "bash:2:1" };
    assert.notEqual(replayStyleKey(structural), replayStyleKey(base));

    const reordered = {
        "--pi-tool-fold": "bash:1:0",
        "--pi-font-size": "13px",
        "--pi-hover-expand": "[]",
        "--pi-status-blacklist": "[]",
        "--pi-status-items": "4",
    };
    assert.equal(replayStyleKey(reordered), replayStyleKey(base));
});

test("rememberCmdSummary: 空命令忽略，缓存超过上限后下一次写入清空", () => {
    const cache = new Map<string, string[]>();
    assert.equal(rememberCmdSummary(cache, "", ["ls"]), false);
    assert.equal(rememberCmdSummary(cache, "c1", []), false);
    assert.equal(rememberCmdSummary(cache, "c1", ["ls"], 2), true);
    rememberCmdSummary(cache, "c2", ["cat"], 2);
    rememberCmdSummary(cache, "c3", ["grep"], 2);
    assert.equal(cache.size, 3);
    rememberCmdSummary(cache, "c4", ["sed"], 2);
    assert.equal(cache.size, 1, "超过上限后的下一次写入应先清空");
    assert.deepEqual(cache.get("c4"), ["sed"]);
});

test("isUserStartBubble: 只有新用户气泡才触发分叉按钮刷新", () => {
    assert.equal(isUserStartBubble({ kind: "startBubble", role: "user" }), true);
    assert.equal(isUserStartBubble({ kind: "startBubble", role: "assistant" }), false);
    assert.equal(isUserStartBubble({ kind: "append", role: "user" }), false);
});

test("shouldFinalizeSnapshot: 旧快照渐进加载的收尾回调不能碰新快照 DOM", () => {
    assert.equal(shouldFinalizeSnapshot(2, 2), true);
    assert.equal(shouldFinalizeSnapshot(1, 2), false);
});

test("appendInputText: 已有输入时用换行追加", () => {
    assert.equal(appendInputText("", "第一句"), "第一句");
    assert.equal(appendInputText("第一句", "第二句"), "第一句\n第二句");
});
