import test from "node:test";
import assert from "node:assert/strict";
import {
    derivePiStateBadges,
    initialPiStateFacts,
    reducePiState,
} from "../../src/bridge/pi-state.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";

function labels(events: PiAllEvent[]): string[] {
    let facts = initialPiStateFacts();
    for (const e of events) facts = reducePiState(facts, e);
    return derivePiStateBadges(facts).map((b) => b.label);
}

test("piState: 进程生命周期标签", () => {
    assert.deepEqual(labels([]), ["未启动"]);
    assert.deepEqual(labels([{ type: "pi_starting" }]), ["启动中"]);
    assert.deepEqual(labels([{ type: "pi_starting" }, { type: "pi_ready" }]), ["就绪"]);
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

test("piState: 运行期活动归约", () => {
    const ready: PiAllEvent[] = [{ type: "pi_ready" }, { type: "agent_start" }];
    assert.deepEqual(labels(ready), ["工作中"]);
    const thinking: PiAllEvent[] = [
        ...ready,
        {
            type: "message_update",
            assistantMessageEvent: { type: "thinking_delta" },
        } as unknown as PiAllEvent,
    ];
    assert.deepEqual(labels(thinking), ["工作中", "思考中"]);
    const withTool: PiAllEvent[] = [
        ...ready,
        {
            type: "tool_execution_start",
            toolCallId: "c1",
            toolName: "bash",
            args: {},
        } as PiAllEvent,
    ];
    assert.deepEqual(labels(withTool), ["工作中", "工具 bash"]);
    const withCompaction: PiAllEvent[] = [
        ...ready,
        { type: "compaction_start", reason: "manual" } as PiAllEvent,
    ];
    assert.deepEqual(labels(withCompaction), ["工作中", "压缩中"]);
    const withRetry: PiAllEvent[] = [
        ...ready,
        {
            type: "auto_retry_start",
            attempt: 1,
            maxAttempts: 3,
            delayMs: 1000,
            errorMessage: "rate limit",
        } as PiAllEvent,
    ];
    assert.deepEqual(labels(withRetry), ["工作中", "重试 1/3"]);
    assert.deepEqual(labels([{ type: "pi_ready" }, { type: "agent_start" }, { type: "agent_settled", aborted: false }]), ["就绪"]);
});

test("piState: 队列数量进入状态", () => {
    const ev = [{ type: "pi_ready" }, { type: "queue_update", steering: ["a"], followUp: ["b", "c"] }] as unknown as PiAllEvent[];
    assert.deepEqual(labels(ev), ["插话 1", "排队 2"]);
});


test("piState: 工具名称 + bash AST 命令摘要 + 截断", () => {
    let facts = reducePiState(initialPiStateFacts(), { type: "pi_ready" });
    facts = reducePiState(facts, {
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "ls | grep a && cat x" },
    } as unknown as PiAllEvent);
    facts = reducePiState(facts, {
        type: "tool_execution_start",
        toolCallId: "c2",
        toolName: "read",
        args: {},
    } as unknown as PiAllEvent);
    let badges = derivePiStateBadges(facts);
    assert.deepEqual(badges.map((b) => b.label), ["工具 bash", "工具 read"]);

    // 模拟 AST 解析结果回填
    facts = {
        ...facts,
        activity: {
            ...facts.activity,
            tools: facts.activity.tools.map((t) =>
                t.callId === "c1" ? { ...t, commands: ["ls", "grep", "cat", "sed", "awk"] } : t,
            ),
        },
    };
    badges = derivePiStateBadges(facts);
    assert.equal(badges[0]?.label, "工具 bash: ls, grep, cat +2");
    assert.ok(badges[0]?.title.includes("sed, awk"));
    assert.equal(badges[1]?.label, "工具 read");

    // 超长命令名截断
    facts = {
        ...facts,
        activity: {
            ...facts.activity,
            tools: [{ callId: "c3", name: "bash", commands: ["a".repeat(40)] }],
        },
    };
    const long = derivePiStateBadges(facts)[0]?.label ?? "";
    assert.ok(long.endsWith("…"));
    assert.ok(long.length <= "工具 bash: ".length + 32);
});
