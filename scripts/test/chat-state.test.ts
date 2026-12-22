/**
 * ChatState 单元测试 —— patch → 权威状态(snapshot)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatState } from "../../src/view/chat/state.js";

test("用户消息 + 助理流式 + 封口", () => {
    const s = new ChatState();
    const emitted: string[] = [];
    s.onChange((p) => emitted.push(p.kind));

    s.apply({ kind: "startBubble", role: "user", text: "hi" });
    s.apply({ kind: "endBubble", stopReason: null, usage: null, model: null });
    s.apply({ kind: "startBubble", role: "assistant", text: "" });
    s.apply({ kind: "append", block: "thinking", text: "想" });
    s.apply({ kind: "append", block: "text", text: "你" });
    s.apply({ kind: "append", block: "text", text: "好" });
    s.apply({ kind: "endBubble", stopReason: null, usage: { output: 3, totalTokens: 10 }, model: "m1" });

    const snap = s.snapshot();
    assert.equal(snap.bubbles.length, 2);

    const user = snap.bubbles[0];
    assert.equal(user.role, "user");
    assert.equal(user.blocks[0].text, "hi");
    assert.equal(user.done, true);

    const ai = snap.bubbles[1];
    assert.equal(ai.role, "assistant");
    assert.equal(ai.blocks.length, 2);
    assert.equal(ai.blocks[0].type, "thinking");
    assert.equal(ai.blocks[1].type, "text");
    assert.equal(ai.blocks[1].text, "你好");
    assert.equal(ai.done, true);
    assert.equal(ai.usage?.totalTokens, 10);
    assert.equal(ai.model, "m1");

    assert.deepEqual(emitted, [
        "startBubble", "endBubble", "startBubble", "append", "append", "append", "endBubble",
    ]);
});

test("封口后又来增量 → 重新打开并续写", () => {
    const s = new ChatState();
    s.apply({ kind: "startBubble", role: "assistant", text: "" });
    s.apply({ kind: "append", block: "text", text: "a" });
    s.apply({ kind: "endBubble", stopReason: null, usage: null, model: null });
    s.apply({ kind: "append", block: "text", text: "b" });
    const b = s.snapshot().bubbles[0];
    assert.equal(b.blocks[0].text, "ab");
    assert.equal(b.done, false);
});

test("工具块生命周期(toolStart/Args/End/Exec*/Result)", () => {
    const s = new ChatState();
    s.apply({ kind: "startBubble", role: "assistant", text: "" });
    s.apply({ kind: "toolStart", callId: "c1", name: "bash" });
    s.apply({ kind: "toolArgs", callId: "c1", text: '{"command":' });
    s.apply({ kind: "toolArgs", callId: "c1", text: '"ls"}' });
    s.apply({ kind: "toolEnd", callId: "c1", args: { args: { command: "ls" } } });
    s.apply({ kind: "toolExecStart", callId: "c1" });
    assert.equal(s.findToolBlock("c1")?.executing, true);
    s.apply({ kind: "toolExecUpdate", callId: "c1", args: { partialParts: [{ type: "text", text: "a" }] } });
    s.apply({ kind: "toolExecEnd", callId: "c1", args: { resultIsError: false } });
    s.apply({
        kind: "toolResult",
        callId: "c1",
        args: { resultParts: [{ type: "text", text: "out" }], resultIsError: false, details: { patch: "x" } },
    });

    const blk = s.findToolBlock("c1");
    if (!blk) throw new Error("应找到工具块 c1");
    assert.equal(blk.toolName, "bash");
    assert.equal(blk.argsText, '{"command":"ls"}');
    assert.equal(blk.toolDone, true);
    assert.equal(blk.executing, false);
    assert.deepEqual(blk.args, { command: "ls" });
    assert.deepEqual(blk.partialParts, [{ type: "text", text: "a" }]);
    assert.deepEqual(blk.resultParts, [{ type: "text", text: "out" }]);
    assert.equal(blk.resultIsError, false);
    assert.deepEqual(blk.details, { patch: "x" });
});

test("压缩结果进 bubbles(compactionBubble)", () => {
    const s = new ChatState();
    s.apply({
        kind: "compactionBubble",
        compactionData: { summary: "摘要", tokensBefore: 100, time: "2026-12-20T00:00:00Z" },
    });
    const b = s.snapshot().bubbles.at(-1);
    if (!b) throw new Error("应有压缩气泡");
    assert.equal(b.role, "compaction");
    assert.equal(b.done, true);
    assert.equal(b.blocks[0].type, "compaction");
    assert.equal(b.blocks[0].summary, "摘要");
    assert.equal(b.blocks[0].tokensBefore, 100);
    assert.ok(b.blocks[0].compId, "应分配 compId");
    assert.ok(s.findCompactionBlock(b.blocks[0].compId ?? ""));
});

test("通知环形缓冲 + removeNotice 广播", () => {
    const s = new ChatState();
    const emitted: string[] = [];
    s.onChange((p) => emitted.push(p.kind));

    s.setNoticeLimit(2);
    s.apply({ kind: "notice", uiNotice: { id: 1, text: "a", level: "info", time: 1 } });
    s.apply({ kind: "notice", uiNotice: { id: 2, text: "b", level: "warn", time: 2 } });
    s.apply({ kind: "notice", uiNotice: { id: 3, text: "c", level: "error", time: 3 } });
    assert.deepEqual(s.snapshot().notices.map((n) => n.id), [2, 3]);

    s.removeNotice(3);
    assert.deepEqual(s.snapshot().notices.map((n) => n.id), [2]);
    assert.equal(emitted.at(-1), "noticeRemove");
});

test("reset 只清空气泡, 不动通知", () => {
    const s = new ChatState();
    s.apply({ kind: "startBubble", role: "assistant", text: "x" });
    s.apply({ kind: "notice", uiNotice: { id: 1, text: "n", level: "info", time: 1 } });
    s.reset();
    const snap = s.snapshot();
    assert.equal(snap.bubbles.length, 0);
    assert.equal(snap.notices.length, 1);
});

test("自定义消息进 bubbles(customBubble)", () => {
    const s = new ChatState();
    s.apply({
        kind: "customBubble",
        customData: { customType: "mode-guard-notice", text: "当前 full 模式", time: "T" },
    });
    const b = s.snapshot().bubbles.at(-1);
    if (!b) throw new Error("应有自定义消息气泡");
    assert.equal(b.role, "custom");
    assert.equal(b.done, true);
    assert.equal(b.blocks[0].type, "custom");
    assert.equal(b.blocks[0].customType, "mode-guard-notice");
    assert.equal(b.blocks[0].text, "当前 full 模式");
    assert.equal(b.blocks[0].time, "T");
});

test("extStatus: 注册顺序固定，空文本不注册，清空保留位置，snapshot 恢复", () => {
    const s = new ChatState();
    s.apply({ kind: "extStatus", key: "ghost", text: null });
    s.apply({ kind: "extStatus", key: "a", text: "A1" });
    s.apply({ kind: "extStatus", key: "b", text: "B1" });
    s.apply({ kind: "extStatus", key: "a", text: "A2" });
    s.apply({ kind: "extStatus", key: "b", text: null });
    s.apply({ kind: "extStatus", key: "c", text: "C1" });
    const snap = s.snapshot();
    assert.deepEqual(snap.statuses, [
        { key: "a", text: "A2" },
        { key: "b", text: null },
        { key: "c", text: "C1" },
    ]);
    s.clearStatuses();
    assert.deepEqual(s.snapshot().statuses, []);
});
