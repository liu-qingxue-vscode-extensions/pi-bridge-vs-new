/**
 * SessionController 单元测试 —— replay(读会话文件路径) / pushTitle(改名直推)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionController } from "../../src/view/session/controller.js";
import { PiClient, buildPiBootArgs } from "../../src/pi/client.js";
import { ChatState } from "../../src/view/chat/state.js";
import { ChatStatus } from "../../src/view/chat/status.js";
import { AgentRuntime } from "../../src/runtime/agent-runtime.js";
import { vsSettings } from "../../src/vs-settings.js";
import { resetConfig, setConfig } from "./vscode-stub.js";

/** 最小 ExtensionContext 替身(SessionStore 只用到 globalState) */
const fakeContext = {
    globalState: { get: () => undefined, update: async () => undefined },
};

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-session-test-"));
const sessionFile = path.join(tmpDir, "2026-01-01_test.jsonl");
fs.writeFileSync(
    sessionFile,
    [
        JSON.stringify({ type: "session", id: "s1", cwd: tmpDir }),
        JSON.stringify({ type: "message", id: "m1", message: { role: "user", content: "hi" } }),
        JSON.stringify({
            type: "message",
            id: "m2",
            message: { role: "assistant", content: [{ type: "text", text: "hello" }], stopReason: "stop" },
        }),
    ].join("\n"),
    "utf8",
);

const pi = new PiClient(tmpDir);
const runtime = new AgentRuntime({
    pi,
    confirm: async () => true,
    warn: () => {},
});
const chatState = new ChatState();
const posted: Array<{ kind: string; payload?: unknown }> = [];
const status = new ChatStatus(pi, (kind, payload) => posted.push({ kind, payload }));
const controller = new SessionController({
    extensionUri: { fsPath: tmpDir } as never,
    context: fakeContext as never,
    pi,
    chatState,
    postChat: (kind, payload) => posted.push({ kind, payload }),
    focusChatInput: () => {},
    showPanel: () => {},
    runtime,
    status,
});

test("replay(读文件) → ChatState 还原气泡, 且不逐条广播 patch(只推全量快照)", async () => {
    posted.length = 0;
    await controller.replay(sessionFile);
    assert.equal(posted.some((p) => p.kind === "patch"), false, "重放历史不应广播 patch 流");
    const bubbles = chatState.snapshot().bubbles;
    assert.equal(bubbles.length, 2);
    assert.equal(bubbles[0].role, "user");
    assert.equal(bubbles[0].blocks[0].text, "hi");
    assert.equal(bubbles[1].role, "assistant");
    assert.equal(bubbles[1].blocks[0].text, "hello");
    assert.equal(bubbles[1].done, true);
});

test("pushTitle(overrideName) → 直推 sessionTitle", async () => {
    await controller.pushTitle("新名字");
    const last = posted.at(-1);
    assert.deepEqual(last, { kind: "sessionTitle", payload: "新名字" });
});

test("replay(不存在的路径) → 无消息不抛错, 也不会惰启动 pi", async () => {
    await controller.replay(path.join(tmpDir, "不存在的文件.jsonl"));
    assert.equal(pi.isStarted(), false, "replay 只是渲染, 不能拉起 pi");
});

test("pushTitle: 跟随界面显示的会话(renderedFile), 而不是 pi 的旧状态缓存", async () => {
    // 带 session_info 名字的会话文件
    const named = path.join(tmpDir, "2026-01-02_named.jsonl");
    fs.writeFileSync(
        named,
        [
            JSON.stringify({ type: "session", id: "s2", cwd: tmpDir }),
            JSON.stringify({ type: "message", id: "m1", message: { role: "user", content: "问" } }),
            JSON.stringify({ type: "session_info", name: "目标会话名" }),
        ].join("\n"),
        "utf8",
    );
    // pi 从没启动过 → 以前这里会直接 return 不动标题
    await controller.replay(named);
    await controller.pushTitle();
    assert.deepEqual(posted.at(-1), { kind: "sessionTitle", payload: "目标会话名" });
    assert.equal(pi.isStarted(), false, "pushTitle 不能拉起 pi");

    // 缓存里没名字也能从文件扫出来
    const unnamed = path.join(tmpDir, "2026-01-03_unnamed.jsonl");
    fs.writeFileSync(
        unnamed,
        [
            JSON.stringify({ type: "session", id: "s3", cwd: tmpDir }),
            JSON.stringify({ type: "message", id: "m1", message: { role: "user", content: "hi" } }),
            JSON.stringify({ type: "session_info", name: "后来才起的名字" }),
        ].join("\n"),
        "utf8",
    );
    posted.length = 0;
    await controller.replay(unnamed);
    await controller.pushTitle();
    assert.equal((posted.at(-1) as { payload: string }).payload, "后来才起的名字");
});

test("rebuildAfterCompaction: 压缩落盘后界面塌缩成 摘要+保留段, 且不拉起 pi", async () => {
    const compacted = path.join(tmpDir, "2026-01-04_compacted.jsonl");
    const before = [
        JSON.stringify({ type: "session", id: "s4", cwd: tmpDir }),
        JSON.stringify({ type: "message", id: "u1", parentId: null, message: { role: "user", content: "旧问题" } }),
        JSON.stringify({
            type: "message",
            id: "a1",
            parentId: "u1",
            message: { role: "assistant", content: [{ type: "text", text: "旧回答" }], stopReason: "stop" },
        }),
        JSON.stringify({ type: "message", id: "u2", parentId: "a1", message: { role: "user", content: "保留问题" } }),
    ];
    fs.writeFileSync(compacted, before.join("\n"), "utf8");
    // 界面先显示压缩前的样子(旧气泡都在)
    chatState.reset();
    await controller.replay(compacted);
    assert.equal(chatState.snapshot().bubbles.length, 3);

    // 模拟 pi 压缩完成: 往会话文件追加一条 compaction 记录
    fs.appendFileSync(
        compacted,
        "\n" +
            JSON.stringify({
                type: "compaction",
                id: "c1",
                parentId: "u2",
                summary: "压缩摘要",
                firstKeptEntryId: "u2",
                tokensBefore: 888,
            }),
        "utf8",
    );
    posted.length = 0;

    await controller.rebuildAfterCompaction();

    const bubbles = chatState.snapshot().bubbles;
    assert.equal(bubbles.length, 2, "摘要气泡 + 保留段");
    assert.equal(bubbles[0].role, "compaction");
    assert.equal(bubbles[1].role, "user");
    assert.equal(bubbles[1].blocks[0].text, "保留问题");
    assert.ok(posted.some((p) => p.kind === "snapshot"), "要推全量快照(前端旧 DOM 才会被替换)");
    assert.ok(posted.some((p) => p.kind === "noticesCleared"), "压缩后清空通知");
    assert.equal(pi.isStarted(), false, "压缩重建必须零子进程");
});

test("applyPendingSession(pi 未启动): 设置 --session 而不是拉起空会话", async () => {
    const target = path.join(tmpDir, "2026-01-05_pending.jsonl");
    fs.writeFileSync(
        target,
        [
            JSON.stringify({ type: "session", id: "s5", cwd: tmpDir }),
            JSON.stringify({ type: "message", id: "u1", parentId: null, message: { role: "user", content: "预览" } }),
        ].join("\n"),
        "utf8",
    );
    const view = controller as unknown as {
        store: {
            listEntries: () => Promise<unknown[]>;
            setPendingSession: (p: string | null) => void;
            getPendingSession: () => string | null;
            getRenderedFile: () => string | null;
        };
    };
    const oldList = view.store.listEntries.bind(view.store);
    view.store.listEntries = async () => [
        { path: target, id: "s5", cwd: tmpDir, createdAt: 1, name: "预览会话" },
    ];
    try {
        view.store.setPendingSession(target);
        await controller.applyPendingSession();
        assert.equal(pi.isStarted(), false, "切会话不能拉起 pi");
        assert.equal(view.store.getPendingSession(), null, "pending 要清掉");
        assert.equal(pi.getBootSession(), target, "应把目标交给 --session 冷启动参数");
        assert.equal(view.store.getRenderedFile(), target);
    } finally {
        view.store.listEntries = oldList;
        controller.clearCurrent();
    }
    assert.equal(pi.getBootSession(), null, "clearCurrent 要清掉 bootSession");
});

test("buildPiBootArgs: --mode rpc + 可选 --session + 可选内置扩展 + 用户额外参数", () => {
    assert.deepEqual(buildPiBootArgs([], null), ["--mode", "rpc"]);
    assert.deepEqual(buildPiBootArgs(["--no-tools"], "/tmp/a.jsonl"), [
        "--mode",
        "rpc",
        "--session",
        "/tmp/a.jsonl",
        "--no-tools",
    ]);
    assert.deepEqual(
        buildPiBootArgs(["--no-tools"], "/tmp/a.jsonl", "/ext/in-pi.mjs"),
        ["--mode", "rpc", "--session", "/tmp/a.jsonl", "-e", "/ext/in-pi.mjs", "--no-tools"],
    );
});

test("buildPiBootArgs: 合并内部与用户扩展 -e/--extension，去重并兼容整段字符串", () => {
    assert.deepEqual(
        buildPiBootArgs(["-e", "/tmp/ext.ts"], null, "/ext/in-pi.mjs"),
        ["--mode", "rpc", "-e", "/ext/in-pi.mjs", "-e", "/tmp/ext.ts"],
    );
    assert.deepEqual(
        buildPiBootArgs(["--extension", "/tmp/ext.ts", "--no-tools"], null, "/ext/in-pi.mjs"),
        ["--mode", "rpc", "-e", "/ext/in-pi.mjs", "-e", "/tmp/ext.ts", "--no-tools"],
    );
    assert.deepEqual(
        buildPiBootArgs(["--extension=/tmp/ext.ts"], null, "/ext/in-pi.mjs"),
        ["--mode", "rpc", "-e", "/ext/in-pi.mjs", "-e", "/tmp/ext.ts"],
    );
    assert.deepEqual(
        buildPiBootArgs(["-e /tmp/ext.ts"], null, "/ext/in-pi.mjs"),
        ["--mode", "rpc", "-e", "/ext/in-pi.mjs", "-e", "/tmp/ext.ts"],
    );
    // 与内部扩展重复的路径去重
    assert.deepEqual(
        buildPiBootArgs(["-e", "/ext/in-pi.mjs"], null, "/ext/in-pi.mjs"),
        ["--mode", "rpc", "-e", "/ext/in-pi.mjs"],
    );
    // -- 之后是位置参数，不再当扩展参数解析
    assert.deepEqual(
        buildPiBootArgs(["--", "-e", "/raw"], null, "/ext/in-pi.mjs"),
        ["--mode", "rpc", "-e", "/ext/in-pi.mjs", "--", "-e", "/raw"],
    );
});

test("showFullHistory 开关: 重放模式在 完整历史(raw) 与 压缩后上下文 间切换", async () => {
    const file = path.join(tmpDir, "2026-01-06_fullhistory.jsonl");
    fs.writeFileSync(
        file,
        [
            JSON.stringify({ type: "session", id: "s6", cwd: tmpDir }),
            JSON.stringify({ type: "message", id: "u1", parentId: null, message: { role: "user", content: "旧问题" } }),
            JSON.stringify({
                type: "message",
                id: "a1",
                parentId: "u1",
                message: { role: "assistant", content: [{ type: "text", text: "旧回答" }], stopReason: "stop" },
            }),
            JSON.stringify({ type: "message", id: "u2", parentId: "a1", message: { role: "user", content: "保留问题" } }),
            JSON.stringify({
                type: "compaction",
                id: "c1",
                parentId: "u2",
                summary: "压缩摘要",
                firstKeptEntryId: "u2",
                tokensBefore: 500,
            }),
        ].join("\n"),
        "utf8",
    );

    try {
        // 默认(压缩后上下文): 摘要 + 保留消息
        resetConfig();
        vsSettings.refresh();
        chatState.reset();
        await controller.replay(file);
        assert.equal(chatState.snapshot().bubbles.length, 2, "默认只显示摘要 + 保留段");

        // 打开开关 → 完整历史(旧消息带 compacted 标注)
        setConfig("pi-bridge", "sessions.showFullHistory", true);
        vsSettings.refresh();
        posted.length = 0;
        await controller.reloadRenderedHistory();
        const full = chatState.snapshot().bubbles;
        assert.equal(full.length, 3, "完整历史: 旧问 + 旧答 + 保留问(不含压缩摘要块)");
        assert.equal(full[0].compacted, true, "旧消息应标为已压缩");
        assert.equal(full[1].compacted, true, "旧回答应标为已压缩");
        assert.equal(full[2].compacted, undefined, "保留消息不标");
        assert.equal(full.some((b) => b.role === "compaction"), false, "完整历史不应出现压缩块");
        assert.ok(posted.some((x) => x.kind === "snapshot"), "切换开关要推快照重画");

        // 关掉开关 → 重新塌缩
        setConfig("pi-bridge", "sessions.showFullHistory", false);
        vsSettings.refresh();
        await controller.reloadRenderedHistory();
        assert.equal(chatState.snapshot().bubbles.length, 2);
    } finally {
        resetConfig();
        vsSettings.refresh();
    }
});

test("replay: 模型/思考等级跟随所渲染会话文件(而不是默认模型)", async () => {
    const file = path.join(tmpDir, "2026-01-07_model.jsonl");
    fs.writeFileSync(
        file,
        [
            JSON.stringify({ type: "session", id: "s7", cwd: tmpDir }),
            JSON.stringify({
                type: "model_change",
                id: "mc1",
                parentId: null,
                provider: "prov-b",
                modelId: "model-b",
            }),
            JSON.stringify({
                type: "thinking_level_change",
                id: "tl1",
                parentId: "mc1",
                thinkingLevel: "high",
            }),
            JSON.stringify({ type: "message", id: "u1", parentId: "tl1", message: { role: "user", content: "问" } }),
        ].join("\n"),
        "utf8",
    );
    posted.length = 0;
    await controller.replay(file);
    const mi = posted.filter((p) => p.kind === "modelInfo").at(-1);
    assert.deepEqual(mi?.payload, { model: "model-b", provider: "prov-b", thinkingLevel: "high" });
    assert.equal(status.currentModelKey, "prov-b/model-b");
    assert.equal(status.currentThinkingLevel, "high");
});

test("clearCurrent: 回到空会话后 pushTitle 不再推旧会话名", async () => {
    controller.clearCurrent();
    const before = posted.length;
    await controller.pushTitle();
    assert.equal(posted.length, before, "没有当前会话文件 → 不动标题");
    assert.equal(pi.isStarted(), false);
});

test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
