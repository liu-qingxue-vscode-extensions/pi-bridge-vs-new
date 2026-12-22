/**
 * token 估算 / 历史缓存 / 重放接入 单元测试
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
    estimateCost,
    estimateSystemTokens,
    estimateTokens,
    hashText,
    makeEstimate,
    textFromContent,
    toolCallText,
} from "../../src/bridge/token-estimate.js";
import { EstimateStore } from "../../src/bridge/estimate-store.js";
import { computeReplayEstimates } from "../../src/bridge/replay-estimate.js";
import { messagesToPatches, type ReplayMessage } from "../../src/bridge/replay.js";
import { ChatState } from "../../src/view/chat/state.js";
import type { ModelPrice } from "../../pub-type/backend-chat-msg/estimate.js";

test("estimateTokens: 汉字≈1/字，英文≈4字符/token，空串=0", () => {
    assert.equal(estimateTokens(""), 0);
    assert.equal(estimateTokens("你好世界"), 4);
    assert.equal(estimateTokens("abcd"), 1);
    assert.equal(estimateTokens("abcde"), 2);
    assert.equal(estimateTokens("a你b好"), 2 + 1); // 汉字2 + 非汉字2/4≈1
});

test("estimateCost: 按百万 token 单价算；无价格=null", () => {
    const price: ModelPrice = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 };
    assert.equal(estimateCost(1_000_000, price, "input"), 1);
    assert.equal(estimateCost(500_000, price, "output"), 1);
    assert.equal(estimateCost(0, price, "input"), 0);
    assert.equal(estimateCost(100, null, "input"), null);
});

test("estimateSystemTokens: 章节 + 工具声明 + 移除工具名都计入", () => {
    const n = estimateSystemTokens({
        sections: { preamble: "系统提示", tools: "- read: 读文件" },
        toolsAdded: [{ description: "工具描述", parameters: { type: "object" } }],
        toolsRemoved: ["old_tool"],
    });
    assert.ok(n > 0);
});

test("textFromContent / toolCallText", () => {
    assert.equal(textFromContent([{ type: "text", text: "a" }, { type: "image", data: "x" }, { type: "text", text: "b" }]), "ab");
    assert.equal(toolCallText("bash", { command: "ls" }), 'bash\n{"command":"ls"}');
});

test("EstimateStore: 写入/命中/指纹不符当未命中/刷新清理级联删块", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-est-store-"));
    const dbPath = path.join(tmp, "cache.sqlite");
    const sessionFile = path.join(tmp, "session.jsonl");
    fs.writeFileSync(sessionFile, "{}\n");
    const store = new EstimateStore(dbPath);
    try {
        const hash = hashText("你好");
        store.putMany(sessionFile, [
            { entryId: "e1", blockKey: "bubble", contentHash: hash, counts: { input: 2, output: 0, thinking: 0 } },
        ]);
        assert.deepEqual(store.get(sessionFile, "e1", "bubble", hash), { input: 2, output: 0, thinking: 0 });
        assert.equal(store.get(sessionFile, "e1", "bubble", "other-hash"), null);
        assert.equal(store.countEntries(), 1);
        fs.rmSync(sessionFile);
        assert.equal(store.pruneMissing(), 1);
        assert.equal(store.countEntries(), 0);
    } finally {
        store.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("computeReplayEstimates: 输入块用下一次回答模型，输出块用本次回答模型；工具合并输入+输出", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-est-replay-"));
    const sessionFile = path.join(tmp, "session.jsonl");
    fs.writeFileSync(sessionFile, "{}\n");
    const store = new EstimateStore(path.join(tmp, "cache.sqlite"));
    const prices = new Map<string, ModelPrice>([
        ["m1", { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }],
        ["m2", { input: 3, output: 4, cacheRead: 0, cacheWrite: 0 }],
    ]);
    const messages: ReplayMessage[] = [
        { role: "user", content: "你好", entryId: "u1" },
        {
            role: "assistant",
            model: "m1",
            entryId: "a1",
            content: [
                { type: "thinking", thinking: "想一下" },
                { type: "text", text: "abcd" },
                { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
            ],
        },
        { role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "文件列表" }], entryId: "t1" },
        { role: "assistant", model: "m2", entryId: "a2", content: [{ type: "text", text: "完成" }] },
    ];
    try {
        const est = computeReplayEstimates(messages, { sessionPath: sessionFile, store, prices });
        const userEst = est.message.get(0);
        assert.ok(userEst);
        assert.equal(userEst.input, estimateTokens("你好"));
        assert.equal(userEst.cost, (estimateTokens("你好") * 1) / 1_000_000);

        const parts = est.assistantParts.get(1);
        assert.ok(parts);
        assert.equal(parts[0]?.thinking, estimateTokens("想一下"));
        assert.equal(parts[1]?.output, 1); // abcd = 1 token
        assert.equal(parts[1]?.cost, 2 / 1_000_000);

        const outEst = est.toolEnd.get("c1");
        assert.ok(outEst);
        assert.equal(outEst.output, estimateTokens(toolCallText("bash", { command: "ls" })));

        const resultEst = est.toolResult.get("c1");
        assert.ok(resultEst);
        assert.equal(resultEst.input, estimateTokens("文件列表"));
        const expectedResultCost = (estimateTokens("文件列表") * 3) / 1_000_000;
        const expectedOutCost = (outEst.output ?? 0) * 2 / 1_000_000;
        assert.ok(resultEst.cost !== null && Math.abs(resultEst.cost - (expectedResultCost + expectedOutCost)) < 1e-12);

        const second = est.assistantParts.get(3);
        assert.ok(second?.[0]);
        assert.equal(second[0].cost, (estimateTokens("完成") * 4) / 1_000_000);

        // 缓存写入后第二次读取结果一致
        assert.ok(store.countEntries() > 0);
        const again = computeReplayEstimates(messages, { sessionPath: sessionFile, store, prices });
        assert.deepEqual(again.message.get(0), userEst);
    } finally {
        store.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("messagesToPatches + ChatState: 估算字段进入快照各块", () => {
    const est = {
        message: new Map([[0, makeEstimate({ input: 2, cost: 0.1 })]]),
        assistantParts: new Map([[1, [makeEstimate({ thinking: 1, cost: 0.2 }), makeEstimate({ output: 1, cost: 0.3 })]]]),
        toolEnd: new Map([["c1", makeEstimate({ output: 5, cost: 0.4 })]]),
        toolResult: new Map([["c1", makeEstimate({ input: 3, output: 5, cost: 0.7 })]]),
    };
    const messages: ReplayMessage[] = [
        { role: "user", content: "你好" },
        {
            role: "assistant",
            content: [
                { type: "thinking", thinking: "想" },
                { type: "text", text: "答" },
                { type: "toolCall", id: "c1", name: "bash", arguments: {} },
            ],
        },
        { role: "toolResult", toolCallId: "c1", content: "ok" },
    ];
    const patches = messagesToPatches(messages, est as never);
    assert.deepEqual(patches[0].kind, "startBubble");
    if (patches[0].kind === "startBubble") assert.deepEqual(patches[0].estimate, est.message.get(0));
    const s = new ChatState();
    for (const p of patches) s.applySilent(p);
    const snap = s.snapshot().bubbles;
    assert.equal(snap[0]?.blocks[0]?.estimate?.input, 2);
    const blocks = snap[1]?.blocks ?? [];
    assert.equal(blocks[0]?.estimate?.thinking, 1);
    assert.equal(blocks[1]?.estimate?.output, 1);
    assert.equal(blocks[2]?.estimate?.input, 3);
    assert.equal(blocks[2]?.estimate?.output, 5);
});

test("messagesToPatches: 真实 usage 全字段与 durationMs 进入快照（Token 总结块数据源）", () => {
    const s = new ChatState();
    const patches = messagesToPatches([
        {
            role: "assistant",
            model: "m1",
            durationMs: 1234,
            content: [{ type: "text", text: "hi" }],
            stopReason: "stop",
            usage: {
                input: 10,
                output: 20,
                cacheRead: 30,
                cacheWrite: 40,
                cacheWrite1h: 5,
                reasoning: 6,
                imageOutput: 7,
                totalTokens: 100,
                cost: { input: 0.1, output: 0.2, cacheRead: 0.3, cacheWrite: 0.4, total: 1.0, totalFromProvider: true },
            },
        },
    ]);
    for (const p of patches) s.applySilent(p);
    const b = s.snapshot().bubbles[0];
    assert.ok(b);
    assert.equal(b.model, "m1");
    assert.equal(b.durationMs, 1234);
    assert.equal(b.usage?.cacheWrite1h, 5);
    assert.equal(b.usage?.imageOutput, 7);
    assert.equal(b.usage?.cost?.total, 1.0);
    assert.equal(b.usage?.cost?.totalFromProvider, true);
    const end = patches.at(-1);
    assert.equal(end?.kind, "endBubble");
    if (end?.kind === "endBubble") assert.equal(end.durationMs, 1234);
});
