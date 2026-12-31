/**
 * replay 单元测试 —— 历史消息 → ChatPatch 序列
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { messagesToPatches } from "../../src/bridge/replay.js";
import { ChatState } from "../../src/view/chat/state.js";

test("用户 + AI 文本/思考 + 工具调用 + 工具结果", () => {
    const patches = messagesToPatches([
        { role: "user", content: "帮我看看" },
        {
            role: "assistant",
            content: [
                { type: "thinking", thinking: "先想一下" },
                { type: "text", text: "好的" },
                { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
            ],
            stopReason: "toolUse",
            model: "m1",
            usage: { output: 5, totalTokens: 12, cost: { total: 0.01 } },
        },
        {
            role: "toolResult",
            toolCallId: "c1",
            content: [{ type: "text", text: "文件列表" }],
            isError: false,
            details: { patch: "d" },
        },
        {
            role: "assistant",
            content: "做完了",
            stopReason: "length",
            model: "m1",
        },
    ]);

    assert.deepEqual(patches[0], { kind: "startBubble", role: "user", text: "帮我看看" });
    assert.deepEqual(patches[1], { kind: "endBubble", stopReason: null, usage: null, model: null });
    assert.deepEqual(patches[2], { kind: "startBubble", role: "assistant", text: "" });
    assert.deepEqual(patches[3], { kind: "append", block: "thinking", text: "先想一下" });
    assert.deepEqual(patches[4], { kind: "append", block: "text", text: "好的" });
    assert.deepEqual(patches[5], { kind: "toolStart", name: "bash", callId: "c1" });
    assert.deepEqual(patches[6], { kind: "toolEnd", callId: "c1", args: { args: { command: "ls" } } });

    const end1 = patches[7];
    assert.equal(end1.kind, "endBubble");
    if (end1.kind !== "endBubble") return;
    assert.equal(end1.stopReason, null, "toolUse 不算异常");
    assert.equal(end1.model, "m1");
    assert.equal(end1.usage?.totalTokens, 12);
    assert.equal(end1.usage?.cost?.total, 0.01);

    const tr = patches[8];
    assert.equal(tr.kind, "toolResult");
    if (tr.kind !== "toolResult") return;
    assert.equal(tr.callId, "c1");
    assert.deepEqual(tr.args?.resultParts, [{ type: "text", text: "文件列表" }]);
    assert.equal(tr.args?.resultIsError, false);
    assert.deepEqual(tr.args?.details, { patch: "d" });

    const end2 = patches.at(-1);
    assert.equal(end2?.kind, "endBubble");
    if (end2?.kind !== "endBubble") return;
    assert.equal(end2.stopReason, "length", "截断要带出来");
    assert.equal(end2.usage, null, "没有 usage → null");
});

test("压缩条目 → compactionBubble", () => {
    const patches = messagesToPatches([
        { role: "__compaction", compaction: { summary: "前情提要", tokensBefore: 999, time: "T" } },
    ]);
    assert.deepEqual(patches, [{
        kind: "compactionBubble",
        compactionData: { summary: "前情提要", tokensBefore: 999, time: "T" },
    }]);
});

test("重放结果喂给 ChatState: 气泡/工具块都能还原", () => {
    const s = new ChatState();
    const patches = messagesToPatches([
        { role: "user", content: "hi" },
        {
            role: "assistant",
            content: [
                { type: "text", text: "跑一下" },
                { type: "toolCall", id: "c9", name: "bash", arguments: { command: "pwd" } },
            ],
            stopReason: "toolUse",
            model: "m",
        },
        { role: "toolResult", toolCallId: "c9", content: "out", isError: true },
        { role: "assistant", content: "结束", stopReason: "stop" },
    ]);
    for (const p of patches) s.apply(p);

    const snap = s.snapshot();
    assert.equal(snap.bubbles.length, 3);
    assert.equal(snap.bubbles[0].role, "user");
    const toolBlk = s.findToolBlock("c9");
    if (!toolBlk) throw new Error("应还原工具块 c9");
    assert.equal(toolBlk.toolName, "bash");
    assert.deepEqual(toolBlk.args, { command: "pwd" });
    assert.equal(toolBlk.resultIsError, true);
    assert.equal(snap.bubbles.at(-1)?.blocks[0].text, "结束");
});

test("自定义消息(custom): display=true 渲染 customBubble, display=false 跳过", () => {
    const patches = messagesToPatches([
        {
            role: "custom",
            customType: "mode-guard-notice",
            content: "已切到 readonly 模式",
            display: true,
            timestamp: "2026-12-20T10:50:14.525Z",
        },
        {
            role: "custom",
            customType: "hidden",
            content: "只在上下文里",
            display: false,
            timestamp: "2026-12-20T10:50:15Z",
        },
        {
            role: "custom",
            customType: "dir-notice",
            content: [{ type: "text", text: "范围已更新" }],
            display: true,
            timestamp: 1797747000000,
        },
    ]);
    assert.deepEqual(patches, [
        {
            kind: "customBubble",
            customData: {
                customType: "mode-guard-notice",
                text: "已切到 readonly 模式",
                time: "2026-12-20T10:50:14.525Z",
            },
        },
        {
            kind: "customBubble",
            customData: {
                customType: "dir-notice",
                text: "范围已更新",
                time: new Date(1797747000000).toISOString(),
            },
        },
    ]);
});

test("完整历史模式: compacted 标记 → compactedMark + 气泡带 compacted", () => {
    const patches = messagesToPatches([
        { role: "user", content: "旧问", compacted: true },
        { role: "assistant", content: "旧答", stopReason: "stop", compacted: true },
        {
            role: "__compaction",
            compaction: { summary: "摘要", tokensBefore: 100, time: "T" },
            compacted: false,
        },
        { role: "user", content: "保留问" },
    ]);
    assert.deepEqual(patches[0], { kind: "compactedMark", on: true });
    assert.equal(patches[1].kind, "startBubble");

    // 应用到 ChatState: 气泡级 compacted 标记正确
    const s = new ChatState();
    for (const p of patches) s.apply(p);
    const bs = s.snapshot().bubbles;
    assert.equal(bs[0].compacted, true, "旧用户消息应标已压缩");
    assert.equal(bs[1].compacted, true, "旧助手消息应标已压缩");
    const comp = bs.find((b) => b.role === "compaction");
    assert.ok(comp, "应有压缩摘要气泡");
    assert.equal(comp.compacted, undefined, "最新摘要不算已压缩");
    const kept = bs.at(-1);
    assert.equal(kept?.role, "user");
    assert.equal(kept?.compacted, undefined, "保留段不算已压缩");
});


test("系统消息（role=system）在历史重放里渲染为 systemBubble 并进入快照", () => {
    const patches = messagesToPatches([
        {
            role: "system",
            content: "",
            timestamp: 1797747000000,
            sections: { preamble: "系统提示", rules: "规则" },
            toolsAdded: [{ name: "read", description: "读文件", parameters: { type: "object" } }],
        },
        { role: "user", content: "你好" },
        {
            role: "system",
            content: "",
            timestamp: "2026-12-21T10:00:00.000Z",
            sections: { rules: "新规则" },
            toolsAdded: [{ name: "repo_grep", description: "搜仓库", parameters: {} }],
            toolsRemoved: [{ name: "old_tool" }],
        },
    ]);
    assert.equal(patches[0].kind, "systemBubble");
    assert.equal(patches[1].kind, "startBubble");
    assert.equal(patches[3].kind, "systemBubble");

    const s = new ChatState();
    for (const p of patches) s.apply(p);
    const bs = s.snapshot().bubbles;
    assert.equal(bs.length, 3);
    assert.equal(bs[0].role, "system");
    assert.equal(bs[0].blocks[0].type, "system");
    assert.equal(bs[0].blocks[0].systemTime, new Date(1797747000000).toISOString());
    assert.deepEqual(bs[0].blocks[0].sections, { preamble: "系统提示", rules: "规则" });
    assert.equal(bs[0].blocks[0].toolsAdded?.[0]?.name, "read");
    assert.equal(bs[2].role, "system");
    assert.deepEqual(bs[2].blocks[0].sections, { rules: "新规则" });
    assert.deepEqual(bs[2].blocks[0].toolsRemoved, ["old_tool"]);
});

test("提案工具（vs_propose_single）在历史重放里按普通工具块显示（含参数与结果）", () => {
    const patches = messagesToPatches([
        { role: "user", content: "改一下" },
        {
            role: "assistant",
            content: [
                { type: "text", text: "先看看" },
                { type: "toolCall", id: "hc1", name: "vs_propose_single", arguments: { file: "a.ts", startLine: 1 } },
            ],
            stopReason: "toolUse",
            model: "m",
        },
        { role: "toolResult", toolCallId: "hc1", content: "提案已提交", isError: false },
    ]);
    assert.ok(patches.some((p) => p.kind === "toolStart" && p.name === "vs_propose_single"));
    assert.ok(patches.some((p) => p.kind === "toolEnd" && p.args?.args?.file === "a.ts"));
    assert.ok(patches.some((p) => p.kind === "toolResult" && p.callId === "hc1"));
});
