/**
 * 会话文件读取 / 压缩裁剪(session-file.ts)单元测试
 *   · 活跃路径(树) / 压缩边界(含元数据条目) / 多次压缩 / 指针失效回落 / raw 标记
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readSessionFile } from "../../src/bridge/session-file.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-sf-test-"));
let seq = 0;

type Rec = Record<string, unknown>;

function writeSession(records: Rec[]): string {
    const file = path.join(tmpDir, `s${seq++}.jsonl`);
    fs.writeFileSync(
        file,
        [JSON.stringify({ type: "session", id: "hdr", cwd: "/tmp/work" }), ...records.map((r) => JSON.stringify(r))]
            .join("\n"),
        "utf8",
    );
    return file;
}

function userMsg(id: string, parentId: string | null, text: string): Rec {
    return { type: "message", id, parentId, message: { role: "user", content: text } };
}
function asstMsg(id: string, parentId: string | null, text: string): Rec {
    return {
        type: "message",
        id,
        parentId,
        message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" },
    };
}
function compaction(id: string, parentId: string | null, summary: string, firstKeptEntryId: string): Rec {
    return { type: "compaction", id, parentId, summary, firstKeptEntryId, tokensBefore: 100, timestamp: "T" };
}

function texts(file: string, raw = false): string[] {
    return readSessionFile(file, { raw }).messages.map((m) => {
        if (m.role === "__compaction") return `C:${m.compaction?.summary ?? ""}`;
        const c = m.content;
        if (typeof c === "string") return `${m.role}:${c}`;
        if (Array.isArray(c)) return `${m.role}:${(c[0] as { text?: string })?.text ?? ""}`;
        return `${m.role}:?`;
    });
}

test("普通会话(无压缩) → 按活跃路径输出消息", () => {
    const f = writeSession([
        userMsg("u1", null, "问1"),
        asstMsg("a1", "u1", "答1"),
        userMsg("u2", "a1", "问2"),
    ]);
    assert.deepEqual(texts(f), ["user:问1", "assistant:答1", "user:问2"]);
});

test("压缩边界可指向没有正文的元数据条目(firstKeptEntryId = model_change)", () => {
    const f = writeSession([
        { type: "model_change", id: "mc0", parentId: null, provider: "p", modelId: "m" },
        userMsg("u1", "mc0", "旧问"),
        asstMsg("a1", "u1", "旧答"),
        { type: "model_change", id: "mc1", parentId: "a1", provider: "p", modelId: "m2" },
        userMsg("u2", "mc1", "保留问"),
        asstMsg("a2", "u2", "保留答"),
        compaction("c1", "a2", "摘要1", "mc1"),
    ]);
    // 只要边界定位正确: 旧的两条消息被压掉, 保留段 + 摘要
    assert.deepEqual(texts(f), [
        "C:摘要1",
        "user:保留问",
        "assistant:保留答",
    ]);
});

test("多次压缩 → 只显示最新摘要 + 最新保留段", () => {
    const f = writeSession([
        userMsg("u1", null, "第一段"),
        asstMsg("a1", "u1", "第一段答"),
        compaction("c1", "a1", "旧摘要", "u1"),
        userMsg("u2", "c1", "第二段"),
        asstMsg("a2", "u2", "第二段答"),
        compaction("c2", "a2", "新摘要", "u2"),
    ]);
    assert.deepEqual(texts(f), ["C:新摘要", "user:第二段", "assistant:第二段答"]);
});

test("树形会话: 被丢弃的分支不显示; 分支上的压缩也不生效", () => {
    // r1 → a1(废弃分支) → cA(废弃分支上的压缩); r1 → u2 → a2(活跃分支)
    const f = writeSession([
        userMsg("r1", null, "根"),
        asstMsg("a1", "r1", "废弃回答"),
        compaction("cA", "a1", "废弃摘要", "r1"),
        userMsg("u2", "r1", "活跃问"),
        asstMsg("a2", "u2", "活跃答"),
    ]);
    assert.deepEqual(texts(f), ["user:根", "user:活跃问", "assistant:活跃答"]);
});

test("指针失效 → 安全回落(摘要 + 全部消息都保留, 不丢内容)", () => {
    const f = writeSession([
        userMsg("u1", null, "旧问"),
        asstMsg("a1", "u1", "旧答"),
        compaction("c1", "a1", "摘要", "不存在的id"),
    ]);
    assert.deepEqual(texts(f), ["C:摘要", "user:旧问", "assistant:旧答"]);
});

test("raw 模式: 只放真实消息(不含压缩摘要块), 压缩边界前标 compacted; 无压缩时一个都不标", () => {
    const f = writeSession([
        userMsg("u1", null, "旧问"),
        asstMsg("a1", "u1", "旧答"),
        userMsg("u2", "a1", "保留问"),
        compaction("c1", "u2", "摘要", "u2"),
    ]);
    const msgs = readSessionFile(f, { raw: true }).messages;
    assert.deepEqual(texts(f, true), ["user:旧问", "assistant:旧答", "user:保留问"]);
    assert.equal(msgs.some((m) => m.role === "__compaction"), false, "完整历史不应有压缩块");
    assert.equal(msgs[0].compacted, true);
    assert.equal(msgs[1].compacted, true);
    assert.equal(msgs[2].compacted, undefined, "保留段不算已压缩");

    const plain = writeSession([userMsg("u1", null, "问")]);
    const rawPlain = readSessionFile(plain, { raw: true }).messages;
    assert.equal(rawPlain[0].compacted, undefined, "无压缩 → 不能误标为已压缩");
});

test("会话累计 usage：assistant + toolResult + 压缩 + usage 条目，压缩/裁剪不丢", () => {
    const f = writeSession([
        userMsg("u1", null, "问"),
        {
            type: "message",
            id: "a1",
            parentId: "u1",
            message: {
                role: "assistant",
                content: [{ type: "text", text: "答" }],
                stopReason: "stop",
                usage: {
                    input: 100,
                    output: 20,
                    cacheRead: 300,
                    cacheWrite: 5,
                    cost: { total: 0.1 },
                },
            },
        },
        {
            type: "message",
            id: "tr1",
            parentId: "a1",
            message: {
                role: "toolResult",
                toolCallId: "c1",
                content: [{ type: "text", text: "工具" }],
                usage: { input: 10, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } },
            },
        },
        {
            type: "usage",
            id: "uw1",
            parentId: "tr1",
            kind: "cache_warm",
            provider: "p",
            model: "m",
            usage: { input: 0, output: 0, cacheRead: 50, cacheWrite: 0, cost: { total: 0.02 } },
        },
        {
            ...compaction("c2", "uw1", "摘要", "u1"),
            usage: { input: 1000, output: 30, cacheRead: 0, cacheWrite: 0, cost: { total: 0.2 } },
        },
    ]);
    const { usage, messages } = readSessionFile(f);
    // 压缩视图只剩摘要 + 保留段，但累计 usage 必须把压缩前/压缩条目/usage 条目全算上
    assert.equal(messages[0].role, "__compaction");
    assert.deepEqual(usage, {
        input: 1110,
        output: 50,
        cacheRead: 350,
        cacheWrite: 5,
        totalTokens: 1515,
        cost: 0.33,
    });
});

test("live 状态(模型/思考/名字/cwd)跟随活跃路径与最新改名", () => {
    const f = writeSession([
        { type: "model_change", id: "m0", parentId: null, provider: "prov", modelId: "m0" },
        userMsg("u1", "m0", "问"),
        // 废弃分支上的模型切换不应覆盖
        { type: "model_change", id: "mBad", parentId: "u1", provider: "prov", modelId: "bad" },
        { type: "thinking_level_change", id: "tBad", parentId: "mBad", thinkingLevel: "low" },
        userMsg("u2", "u1", "活跃"),
        { type: "model_change", id: "mGood", parentId: "u2", provider: "prov2", modelId: "good" },
        { type: "thinking_level_change", id: "tGood", parentId: "mGood", thinkingLevel: "high" },
        { type: "session_info", timestamp: "t1", name: "旧名" },
        { type: "session_info", timestamp: "t2", name: "新名" },
    ]);
    const { messages, live } = readSessionFile(f);
    assert.equal(messages.length, 2, "活跃路径上只有两条消息");
    assert.equal(live.model, "good");
    assert.equal(live.provider, "prov2");
    assert.equal(live.thinkingLevel, "high");
    assert.equal(live.name, "新名");
    assert.equal(live.cwd, "/tmp/work");
});

test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("会话文件里的 custom_message: 进重放(display=false 保留在消息里但渲染时跳过)", () => {
    const f = writeSession([
        userMsg("u1", null, "问"),
        {
            type: "custom_message",
            id: "cm1",
            parentId: "u1",
            customType: "mode-guard-notice",
            content: "已切到 full 模式",
            display: true,
            timestamp: "2026-12-20T10:50:54.222Z",
        },
        {
            type: "custom_message",
            id: "cm2",
            parentId: "cm1",
            customType: "hidden-notice",
            content: "上下文注入但隐藏",
            display: false,
            timestamp: "2026-12-20T10:50:55.000Z",
        },
        asstMsg("a1", "cm2", "好的"),
    ]);
    const { messages } = readSessionFile(f);
    assert.equal(messages.length, 4);
    assert.equal(messages[1].role, "custom");
    assert.equal(messages[1].customType, "mode-guard-notice");
    assert.equal(messages[1].display, true);
    assert.equal(messages[2].display, false);
    // 模型/名字等 live 逻辑不受影响
    assert.equal(readSessionFile(f).live.name, undefined);
});

test("压缩边界可以落在 custom_message 上(保留段含自定义消息)", () => {
    const f = writeSession([
        userMsg("u1", null, "旧问"),
        asstMsg("a1", "u1", "旧答"),
        {
            type: "custom_message",
            id: "cm1",
            parentId: "a1",
            customType: "dir-notice",
            content: "范围提示",
            display: true,
            timestamp: "T",
        },
        asstMsg("a2", "cm1", "新答"),
        compaction("c1", "a2", "摘要", "cm1"),
    ]);
    const msgs = readSessionFile(f).messages;
    assert.equal(msgs[0].role, "__compaction");
    assert.equal(msgs[1].role, "custom");
    assert.equal(msgs[1].customType, "dir-notice");
    assert.equal(msgs[2].role, "assistant");
});

test("中间带 id 的 session_info 不能打断 parentId 链(否则更早的历史会丢)", () => {
    const f = writeSession([
        userMsg("u0", null, "你好"),
        { type: "session_info", id: "si1", parentId: "u0", name: "main" },
        asstMsg("a0", "si1", "你好！"),
        userMsg("u1", "a0", "继续"),
        compaction("c1", "u1", "摘要", "u0"),
    ]);
    const raw = readSessionFile(f, { raw: true });
    // 完整历史(raw)必须从最开头的"你好"开始(即使中间有 session_info)
    assert.equal(raw.messages[0].role, "user");
    assert.equal(raw.messages[0].content, "你好");
    assert.ok(
        raw.messages.some((m) => JSON.stringify(m.content ?? "").includes("你好！")),
        "session_info 之后的消息也在",
    );
    // 压缩模式: 边界 firstKeptEntryId=u0 → 也必须能找到 u0(位于 session_info 之前)
    const trimmed = readSessionFile(f);
    assert.equal(trimmed.messages[0].role, "__compaction");
    assert.equal(trimmed.messages[1].role, "user", "保留段应从 u0 开始");
    assert.equal(trimmed.messages[1].content, "你好");
});
