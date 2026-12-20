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

test("raw 模式: 压缩边界前标 compacted; 无压缩时一个都不标", () => {
    const f = writeSession([
        userMsg("u1", null, "旧问"),
        asstMsg("a1", "u1", "旧答"),
        userMsg("u2", "a1", "保留问"),
        compaction("c1", "u2", "摘要", "u2"),
    ]);
    const msgs = readSessionFile(f, { raw: true }).messages;
    assert.deepEqual(texts(f, true), ["user:旧问", "assistant:旧答", "user:保留问", "C:摘要"]);
    assert.equal(msgs[0].compacted, true);
    assert.equal(msgs[1].compacted, true);
    assert.equal(msgs[2].compacted, undefined, "保留段不算已压缩");
    assert.equal(msgs[3].compacted, false, "最新摘要不算已压缩");

    const plain = writeSession([userMsg("u1", null, "问")]);
    const rawPlain = readSessionFile(plain, { raw: true }).messages;
    assert.equal(rawPlain[0].compacted, undefined, "无压缩 → 不能误标为已压缩");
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
