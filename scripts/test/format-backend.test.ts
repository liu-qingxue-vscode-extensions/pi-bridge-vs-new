/**
 * format-backend 单元测试 —— pi 事件 → BackendMessage / ChatPatch
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { toChatPatch } from "../../src/bridge/format-backend.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";
import type { BackendMessage, BackMsg } from "../../src/types/back-type.js";

/** 构造测试事件(真实事件是深联合, 这里只关心用到的字段) */
function ev(raw: object): PiAllEvent {
    return raw as PiAllEvent;
}

type Patch = BackMsg<"patch">["payload"];

function run(event: unknown): BackendMessage[] {
    const out: BackendMessage[] = [];
    toChatPatch(ev(event as object), (m) => out.push(m));
    return out;
}

function patchesOf(out: BackendMessage[]): Patch[] {
    return out.filter((m): m is BackMsg<"patch"> => m.kind === "patch").map((m) => m.payload);
}

test("message_start(user) → startBubble", () => {
    const ps = patchesOf(run({ type: "message_start", message: { role: "user", content: "你好" } }));
    assert.deepEqual(ps, [{ kind: "startBubble", role: "user", text: "你好" }]);
});

test("message_start(assistant) → startBubble 只取 text 块", () => {
    const ps = patchesOf(run({
        type: "message_start",
        message: { role: "assistant", content: [{ type: "text", text: "hi" }, { type: "image" }] },
    }));
    assert.deepEqual(ps, [{ kind: "startBubble", role: "assistant", text: "hi" }]);
});

test("message_start(toolResult) → toolResult(字段原样带过去)", () => {
    const ps = patchesOf(run({
        type: "message_start",
        message: {
            role: "toolResult",
            toolCallId: "c1",
            content: [{ type: "text", text: "ok" }],
            isError: false,
            details: { patch: "p" },
        },
    }));
    assert.equal(ps.length, 1);
    const p = ps[0];
    assert.equal(p.kind, "toolResult");
    if (p.kind !== "toolResult") return;
    assert.equal(p.callId, "c1");
    assert.deepEqual(p.args?.resultParts, [{ type: "text", text: "ok" }]);
    assert.equal(p.args?.resultIsError, false);
    assert.deepEqual(p.args?.details, { patch: "p" });
});

test("message_update: 增量 / 工具生命周期 / 思考边界", () => {
    const cases: Array<[object, Patch]> = [
        [{ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "你" } },
         { kind: "append", block: "text", text: "你" }],
        [{ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "嗯" } },
         { kind: "append", block: "thinking", text: "嗯" }],
        [{ type: "message_update", assistantMessageEvent: { type: "toolcall_delta", contentIndex: 1, delta: "{" } },
         { kind: "toolArgs", callId: "", text: "{" }],
        [{ type: "message_update", assistantMessageEvent: { type: "toolcall_start", contentIndex: 1, id: "c1", toolName: "bash" } },
         { kind: "toolStart", name: "bash", callId: "c1" }],
        [{ type: "message_update", assistantMessageEvent: { type: "toolcall_end", contentIndex: 1, toolCall: { id: "c1", name: "bash", arguments: { command: "ls" } } } },
         { kind: "toolEnd", callId: "c1", args: { args: { command: "ls" } } }],
        [{ type: "message_update", assistantMessageEvent: { type: "thinking_start" } }, { kind: "thinkStart" }],
        [{ type: "message_update", assistantMessageEvent: { type: "thinking_end" } }, { kind: "thinkEnd" }],
    ];
    for (const [event, want] of cases) {
        assert.deepEqual(patchesOf(run(event)), [want], JSON.stringify(event));
    }
});

test("message_end: 正常结束 stopReason=null; 异常保留; 用户消息只封口", () => {
    const normal = patchesOf(run({
        type: "message_end",
        message: { role: "assistant", stopReason: "stop", usage: { output: 2, totalTokens: 5 }, model: "m" },
    }));
    assert.deepEqual(normal, [
        { kind: "endBubble", stopReason: null, usage: { output: 2, totalTokens: 5 }, model: "m" },
    ]);

    const cut = patchesOf(run({ type: "message_end", message: { role: "assistant", stopReason: "length" } }));
    assert.deepEqual(cut, [{ kind: "endBubble", stopReason: "length", usage: null, model: null }]);

    const user = patchesOf(run({ type: "message_end", message: { role: "user" } }));
    assert.deepEqual(user, [{ kind: "endBubble", stopReason: null, usage: null, model: null }]);

    // 工具结果消息不发 endBubble
    assert.deepEqual(patchesOf(run({ type: "message_end", message: { role: "toolResult" } })), []);
});

test("message_start(system) → systemBubble（初始系统提示 / 后续上下文更新）", () => {
    const initial = patchesOf(run({
        type: "message_start",
        message: {
            role: "system",
            content: "",
            timestamp: 1797747000000,
            sections: { preamble: "你是助手", tools: "- read: 读文件", rules: "规则" },
            toolsAdded: [
                { name: "read", description: "读取文件", parameters: { type: "object", properties: { path: { type: "string" } } } },
                { description: "缺名字的畸形工具应跳过" },
            ],
        },
    }));
    assert.deepEqual(initial, [{
        kind: "systemBubble",
        systemData: {
            time: new Date(1797747000000).toISOString(),
            sections: { preamble: "你是助手", tools: "- read: 读文件", rules: "规则" },
            toolsAdded: [{
                name: "read",
                description: "读取文件",
                parameters: { type: "object", properties: { path: { type: "string" } } },
            }],
            toolsRemoved: [],
        },
    }]);

    const update = patchesOf(run({
        type: "message_start",
        message: {
            role: "system",
            content: "",
            timestamp: "2026-12-21T10:00:00.000Z",
            sections: { tools: null, rules: "新规则" },
            toolsRemoved: [{ name: "repo_grep" }, "old_tool"],
        },
    }));
    assert.equal(update.length, 1);
    assert.deepEqual(update[0], {
        kind: "systemBubble",
        systemData: {
            time: "2026-12-21T10:00:00.000Z",
            sections: { tools: null, rules: "新规则" },
            toolsAdded: [],
            toolsRemoved: ["repo_grep", "old_tool"],
        },
    });

    // 内容为空的 system 消息不产生气泡
    assert.deepEqual(patchesOf(run({ type: "message_start", message: { role: "system", content: "" } })), []);
    // system 的 message_end 不需要额外封口
    assert.deepEqual(patchesOf(run({ type: "message_end", message: { role: "system" } })), []);
});

test("agent_start / agent_settled / queue_update 直推 BackendMessage", () => {
    assert.deepEqual(run({ type: "agent_start" }), [{ kind: "agentState", payload: "working" }]);
    assert.deepEqual(run({ type: "agent_settled" }), [{ kind: "agentState", payload: "idle" }]);
    assert.deepEqual(run({ type: "queue_update", steering: ["a"], followUp: [] }), [
        { kind: "queueUpdate", payload: { steering: ["a"], followUp: [] } },
    ]);
});

test("auto_retry_start / end → retryNotice", () => {
    const start = patchesOf(run({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 500, errorMessage: "boom" }));
    assert.deepEqual(start, [{
        kind: "retryNotice",
        retryPatch: { attempt: 1, maxAttempts: 3, delayMs: 500, message: "boom" },
    }]);

    const end = patchesOf(run({ type: "auto_retry_end", success: true, attempt: 1 }));
    assert.equal(end.length, 1);
    assert.equal(end[0].kind, "retryNotice");
    if (end[0].kind !== "retryNotice") return;
    assert.equal(end[0].retryPatch.final, true);
    assert.equal(end[0].retryPatch.success, true);
});

test("compaction_start / end", () => {
    assert.deepEqual(patchesOf(run({ type: "compaction_start", reason: "manual" })), [
        { kind: "compactionStart", payload: { reason: "manual" } },
    ]);
    const end = patchesOf(run({
        type: "compaction_end",
        reason: "manual",
        aborted: false,
        willRetry: false,
        result: { summary: "s", tokensBefore: 100, estimatedTokensAfter: 50 },
    }));
    assert.equal(end.length, 1);
    assert.equal(end[0].kind, "compactionEnd");
    if (end[0].kind !== "compactionEnd") return;
    assert.equal(end[0].payload.tokensBefore, 100);
    assert.equal(end[0].payload.tokensAfter, 50);
    assert.equal(end[0].payload.aborted, false);
});

test("extension_ui_request(notify) → notice, 其它 method 不归 format 层", () => {
    const out = run({ type: "extension_ui_request", id: "x", method: "notify", message: " hello ", notifyType: "warning" });
    const notices = patchesOf(out);
    assert.equal(notices.length, 1);
    const p = notices[0];
    assert.equal(p.kind, "notice");
    if (p.kind !== "notice") return;
    assert.equal(p.uiNotice.text, "hello");
    assert.equal(p.uiNotice.level, "warn");
    assert.equal(typeof p.uiNotice.id, "number");
    assert.equal(typeof p.uiNotice.time, "number");

    // confirm 这类需要回复的 → format 层不管(由 InteractionHost 消费)
    assert.deepEqual(patchesOf(run({ type: "extension_ui_request", id: "y", method: "confirm", title: "t", message: "m" })), []);
    // notifyType error / 缺省
    const errOut = patchesOf(run({ type: "extension_ui_request", id: "z", method: "notify", message: "x", notifyType: "error" }));
    assert.equal(errOut[0]?.kind === "notice" ? errOut[0].uiNotice.level : "", "error");
    const infoOut = patchesOf(run({ type: "extension_ui_request", id: "w", method: "notify", message: "y" }));
    assert.equal(infoOut[0]?.kind === "notice" ? infoOut[0].uiNotice.level : "", "info");
});

test("stderr → 按行拆成多条 warn 通知", () => {
    const ps = patchesOf(run({ type: "stderr", text: "第一行\n\n  第二行  \n" }));
    assert.equal(ps.length, 2);
    const [a, b] = ps;
    assert.equal(a.kind === "notice" ? a.uiNotice.text : "", "第一行");
    assert.equal(b.kind === "notice" ? b.uiNotice.text : "", "第二行");
    assert.equal(a.kind === "notice" ? a.uiNotice.level : "", "warn");
    if (a.kind === "notice" && b.kind === "notice") {
        assert.ok(b.uiNotice.id > a.uiNotice.id, "通知 id 递增");
    }
});

test("不处理的事件不产生任何消息", () => {
    assert.deepEqual(patchesOf(run({ type: "pi_exit", code: 0, signal: null })), []);
    assert.deepEqual(patchesOf(run({ type: "pi_stdout_raw", text: "垃圾" })), []);
    assert.deepEqual(run({ type: "pi_spawn_error", text: "spawn fail" }), []);
    assert.deepEqual(run({ type: "some_unknown_event" }), []);
});

test("message_start(custom): 渲染成 customBubble; display=false 不渲染", () => {
    const ps = patchesOf(
        run({
            type: "message_start",
            message: {
                role: "custom",
                customType: "mode-guard-notice",
                content: "当前处于 full 模式",
                display: true,
                timestamp: 1797746990000,
            },
        }),
    );
    assert.deepEqual(ps, [
        {
            kind: "customBubble",
            customData: {
                customType: "mode-guard-notice",
                text: "当前处于 full 模式",
                time: new Date(1797746990000).toISOString(),
            },
        },
    ]);

    const hidden = patchesOf(
        run({
            type: "message_start",
            message: { role: "custom", customType: "secret", content: "不该显示", display: false },
        }),
    );
    assert.equal(hidden.length, 0);
});




test("并行工具调用：toolcall_delta/end 按 contentIndex 对上各自 callId", () => {
    const out: Patch[] = [];
    const feed = (assistantMessageEvent: object) =>
        out.push(...patchesOf(run({ type: "message_update", assistantMessageEvent })));
    feed({ type: "toolcall_start", contentIndex: 1, id: "c1", toolName: "bash" });
    feed({ type: "toolcall_delta", contentIndex: 1, delta: '{"command":' });
    feed({ type: "toolcall_start", contentIndex: 2, id: "c2", toolName: "bash" });
    feed({ type: "toolcall_delta", contentIndex: 2, delta: '{"command":"echo"}' });
    feed({ type: "toolcall_end", contentIndex: 1, toolCall: { id: "c1", name: "bash", arguments: { command: "ls" } } });
    feed({ type: "toolcall_end", contentIndex: 2, toolCall: { id: "c2", name: "bash", arguments: { command: "echo" } } });

    const args = out.filter((p) => p.kind === "toolArgs");
    assert.deepEqual(args.map((p) => (p.kind === "toolArgs" ? p.callId : "")), ["c1", "c2"]);
    const ends = out.filter((p) => p.kind === "toolEnd");
    assert.deepEqual(
        ends.map((p) => (p.kind === "toolEnd" ? p.callId : "")),
        ["c1", "c2"],
    );
});

test("extension_ui_request(setStatus) → extStatus patch；缺失/空 statusText = 清空", () => {
    const set = patchesOf(
        run({
            type: "extension_ui_request",
            id: "st1",
            method: "setStatus",
            statusKey: "mcp",
            statusText: "\u001b[38;2;240;160;64m🔌 MCP: 1 server enabled\u001b[39m",
        }),
    );
    assert.deepEqual(set, [{ kind: "extStatus", key: "mcp", text: "\u001b[38;2;240;160;64m🔌 MCP: 1 server enabled\u001b[39m" }]);
    assert.deepEqual(
        patchesOf(run({ type: "extension_ui_request", id: "st2", method: "setStatus", statusKey: "mcp" })),
        [{ kind: "extStatus", key: "mcp", text: null }],
    );
    assert.deepEqual(
        patchesOf(run({ type: "extension_ui_request", id: "st3", method: "setStatus", statusKey: "mcp", statusText: "" })),
        [{ kind: "extStatus", key: "mcp", text: null }],
    );
    assert.deepEqual(patchesOf(run({ type: "extension_ui_request", id: "st4", method: "setStatus", statusKey: "  " })), []);
});

test("response: 失败应答 → error 通知；成功应答不渲染", () => {
    const failed = patchesOf(run({
        type: "response",
        command: "compact",
        success: false,
        error: "会话不存在",
    }));
    assert.equal(failed.length, 1);
    const p = failed[0];
    assert.equal(p.kind, "notice");
    if (p.kind !== "notice") return;
    assert.equal(p.uiNotice.level, "error");
    assert.equal(p.uiNotice.text, "命令 compact 失败：会话不存在");

    assert.deepEqual(patchesOf(run({ type: "response", command: "compact", success: true })), []);
});
