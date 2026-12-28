import test from "node:test";
import assert from "node:assert/strict";
import {
    derivePiStateBadges,
    initialPiStateFacts,
    reducePiState,
    setPendingInteraction,
    updateToolCommands,
} from "../../src/bridge/pi-state.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";

function labels(events: PiAllEvent[]): string[] {
    let facts = initialPiStateFacts();
    for (const e of events) facts = reducePiState(facts, e);
    return derivePiStateBadges(facts).map((b) => b.label);
}

function firstBadge(events: PiAllEvent[]) {
    let facts = initialPiStateFacts();
    for (const e of events) facts = reducePiState(facts, e);
    return derivePiStateBadges(facts)[0];
}

test("piState: 进程生命周期标签；空闲为绿色 ok", () => {
    assert.deepEqual(labels([]), ["未启动"]);
    assert.deepEqual(labels([{ type: "pi_starting" }]), ["启动中"]);
    const ready = firstBadge([{ type: "pi_starting" }, { type: "pi_ready" }]);
    assert.equal(ready?.label, "空闲");
    assert.equal(ready?.tone, "ok");
    let facts = reducePiState(initialPiStateFacts(), { type: "pi_starting" });
    facts = reducePiState(facts, { type: "pi_ready" });
    facts = reducePiState(facts, { type: "pi_exit", code: 1, signal: null });
    const exited = derivePiStateBadges(facts);
    assert.equal(exited[0]?.label, "已退出");
    assert.equal(exited[0]?.tone, "error");
    assert.deepEqual(
        derivePiStateBadges(
            reducePiState(initialPiStateFacts(), { type: "pi_start_failed", error: "boom" }),
        ).map((b) => b.label),
        ["启动失败"],
    );
});

test("piState: 最近事件覆盖（下一个事件抢走）", () => {
    const ready: PiAllEvent[] = [{ type: "pi_ready" }];
    const ev = (e: unknown): PiAllEvent => e as PiAllEvent;
    assert.deepEqual(labels([...ready, ev({ type: "agent_start" })]), ["工作中"]);
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_update", assistantMessageEvent: { type: "thinking_delta" } }),
        ]),
        ["工作中 · 思考"],
    );
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_update", assistantMessageEvent: { type: "text_delta" } }),
        ]),
        ["工作中 · 输出"],
    );
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", toolName: "bash" } }),
        ]),
        ["工作中 · 生成参数 bash"],
    );
    // toolcall_delta 没有 toolName → 沿用上一次工具名
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", toolName: "bash" } }),
            ev({ type: "message_update", assistantMessageEvent: { type: "toolcall_delta" } }),
        ]),
        ["工作中 · 生成参数 bash"],
    );
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_update", assistantMessageEvent: { type: "thinking_delta" } }),
            ev({ type: "message_start", message: { role: "user" } }),
        ]),
        ["收到消息"],
    );
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_end", message: { role: "assistant", stopReason: "stop" } }),
        ]),
        ["回答完成"],
    );
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_end", message: { role: "assistant", stopReason: "aborted" } }),
        ]),
        ["回答已中断"],
    );
    assert.deepEqual(
        labels([
            ...ready,
            ev({ type: "agent_start" }),
            ev({ type: "message_end", message: { role: "assistant", stopReason: "error" } }),
        ]),
        ["回答失败"],
    );
    assert.deepEqual(
        labels([...ready, ev({ type: "agent_start" }), ev({ type: "agent_settled", aborted: false })]),
        ["空闲"],
    );
});

test("piState: 工具事件 + bash AST 命令摘要 + 截断", () => {
    const ev = (e: unknown): PiAllEvent => e as PiAllEvent;
    let facts = reducePiState(initialPiStateFacts(), { type: "pi_ready" });
    facts = reducePiState(facts, ev({
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "ls | grep a && cat x" },
    }));
    facts = reducePiState(facts, ev({ type: "tool_execution_start", toolCallId: "c2", toolName: "read", args: {} }));
    // 最新工具事件抢占显示
    let badges = derivePiStateBadges(facts);
    assert.deepEqual(badges.map((b) => b.label), ["工具 read"]);

    facts = updateToolCommands(facts, "c1", ["ls", "grep", "cat", "sed", "awk"]);
    // c1 不是 lastEvent（c2 抢走了），不应改显示；切回 c1 时更新
    assert.equal(derivePiStateBadges(facts)[0]?.label, "工具 read");
    facts = reducePiState(facts, ev({ type: "tool_execution_start", toolCallId: "c1", toolName: "bash", args: {} }));
    facts = updateToolCommands(facts, "c1", ["ls", "grep", "cat", "sed", "awk"]);
    badges = derivePiStateBadges(facts);
    assert.equal(badges[0]?.label, "工具 bash: ls, grep, cat +2");
    assert.ok(badges[0]?.title.includes("sed, awk"));

    facts = updateToolCommands(facts, "c1", ["a".repeat(40)]);
    const long = derivePiStateBadges(facts)[0]?.label ?? "";
    assert.ok(long.endsWith("…"));
    assert.ok(long.length <= "工具 bash: ".length + 32);

    facts = reducePiState(facts, ev({ type: "tool_execution_end", toolCallId: "c1", toolName: "bash", isError: false }));
    assert.equal(derivePiStateBadges(facts)[0]?.label, "工具 bash 完成");
    assert.equal(derivePiStateBadges(facts)[0]?.tone, "ok");
    facts = reducePiState(facts, ev({ type: "tool_execution_end", toolCallId: "c2", toolName: "read", isError: true }));
    assert.equal(derivePiStateBadges(facts)[0]?.label, "工具 read 失败");
    assert.equal(derivePiStateBadges(facts)[0]?.tone, "error");
});

test("piState: 压缩 / 重试 / 队列事件", () => {
    const ev = (e: unknown): PiAllEvent => e as PiAllEvent;
    const ready: PiAllEvent[] = [{ type: "pi_ready" }];
    assert.deepEqual(labels([...ready, ev({ type: "compaction_start", reason: "manual" })]), ["压缩中"]);
    assert.deepEqual(
        labels([...ready, ev({ type: "compaction_start", reason: "manual" }), ev({ type: "compaction_end", aborted: false, result: undefined, reason: "manual", willRetry: false })]),
        ["压缩完成"],
    );
    assert.deepEqual(
        labels([...ready, ev({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 1000, errorMessage: "rate limit" })]),
        ["重试 1/3"],
    );
    assert.deepEqual(
        labels([...ready, ev({ type: "auto_retry_end", success: true, attempt: 1 })]),
        ["重试成功"],
    );
    assert.deepEqual(
        labels([...ready, ev({ type: "queue_update", steering: ["a"], followUp: ["b", "c"] })]),
        ["插话 1 · 排队 2"],
    );
    assert.deepEqual(
        labels([...ready, ev({ type: "queue_update", steering: [], followUp: [] })]),
        ["空闲"],
    );
});

test("piState: 等待交互时显示请求交互中（pi 空闲也保持），清除后回到空闲", () => {
    const ev = (e: unknown): PiAllEvent => e as PiAllEvent;
    let facts = reducePiState(initialPiStateFacts(), { type: "pi_ready" });
    facts = reducePiState(
        facts,
        ev({
            type: "extension_ui_request",
            id: "q1",
            method: "select",
            title: "是否允许执行该命令？",
            options: ["允许", "拒绝"],
        }),
    );
    let badges = derivePiStateBadges(facts);
    assert.equal(badges[0]?.label, "请求交互中");
    assert.equal(badges[0]?.tone, "warn");
    assert.ok(badges[0]?.title.includes("是否允许执行该命令？"));
    assert.ok(badges[0]?.title.includes("选择"));

    // pi 处于空闲(agent_settled)时仍然保留请求交互显示
    facts = reducePiState(facts, ev({ type: "agent_settled", aborted: false }));
    assert.equal(derivePiStateBadges(facts)[0]?.label, "请求交互中");

    facts = setPendingInteraction(facts, null);
    assert.equal(derivePiStateBadges(facts)[0]?.label, "空闲");
});

test("piState: 更多事件（会话改名 / 思考等级 / 通知 / 分支摘要）进入顶栏流转", () => {
    const ev = (e: unknown): PiAllEvent => e as PiAllEvent;
    const ready: PiAllEvent[] = [{ type: "pi_ready" }];
    assert.deepEqual(labels([...ready, ev({ type: "session_info_changed", name: "demo" })]), ["会话：demo"]);
    assert.deepEqual(labels([...ready, ev({ type: "thinking_level_changed", level: "high" })]), ["思考等级：high"]);
    assert.deepEqual(
        labels([...ready, ev({ type: "extension_ui_request", id: "n1", method: "notify", message: "hi", notifyType: "info" })]),
        ["收到通知"],
    );
    assert.deepEqual(
        labels([...ready, ev({ type: "entry_appended", entry: { type: "branch_summary" } })]),
        ["分支摘要已生成"],
    );
});
