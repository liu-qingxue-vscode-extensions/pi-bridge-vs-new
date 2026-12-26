/**
 * ChatHost 发消息路由测试:
 *   · 空闲 → prompt
 *   · agent 工作中 → steer + 先推 inserting(前端「待插话」条)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatHost } from "../../src/view/chat/host.js";
import { ChatState } from "../../src/view/chat/state.js";
import { AgentRuntime } from "../../src/runtime/agent-runtime.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";

function setup() {
    const listeners = new Set<(e: PiAllEvent) => void>();
    const commands: Array<{ type: string; message?: string; streamingBehavior?: string }> = [];
    const posted: Array<{ kind: string; payload?: unknown }> = [];
    const pi = {
        onEvent(h: (e: PiAllEvent) => void) {
            listeners.add(h);
            return () => {
                listeners.delete(h);
            };
        },
        async send(cmd: { type: string; message?: string; streamingBehavior?: string }) {
            commands.push(cmd);
            if (cmd.type === "clear_queue") {
                return {
                    type: "response",
                    command: "clear_queue",
                    success: true,
                    data: { steering: [], followUp: [] },
                };
            }
            if (cmd.type === "prompt") {
                // 模拟 pi：扩展命令立即 handled，普通消息在 streaming 下 queued
                const isCommand = (cmd.message ?? "").trim().startsWith("/");
                return {
                    type: "response",
                    command: "prompt",
                    success: true,
                    data: { disposition: isCommand ? "handled" : "queued" },
                };
            }
            return { type: "response", command: cmd.type, success: true };
        },
        getCwd: () => "/tmp",
        isStarted: () => true,
    };
    const interaction = {
        hasPending: () => false,
        appendInsertion: () => {},
        interrupt: () => "",
    };
    const emit = (ev: unknown): void => {
        for (const h of [...listeners]) h(ev as PiAllEvent);
    };
    const runtime = new AgentRuntime({
        pi: pi as never,
        confirm: async () => true,
        warn: () => {},
    });
    const host = new ChatHost({
        pi: pi as never,
        post: (kind, payload) => posted.push({ kind, payload }),
        status: {} as never,
        interaction: interaction as never,
        chatState: new ChatState(),
        sessions: { applyPendingSession: async () => {} } as never,
        openSettings: () => {},
        openSkills: () => {},
        commands: {} as never,
        runtime,
        saveNoticePanelHeight: () => {},
    });
    return { host, emit, commands, posted };
}

test("空闲发消息 → prompt, 不推 inserting", async () => {
    const { host, commands, posted } = setup();
    await host.handle({ kind: "prompt", text: "你好" } as never);
    assert.deepEqual(commands, [{ type: "prompt", message: "你好" }]);
    assert.equal(posted.some((p) => p.kind === "inserting"), false);
});

test("agent 工作中发消息 → 走 prompt+streamingBehavior=steer（队列由 queue_update 驱动渲染）", async () => {
    const { host, emit, commands, posted } = setup();
    emit({ type: "agent_start" });
    await host.handle({ kind: "prompt", text: "顺便问一句" } as never);
    assert.deepEqual(commands, [
        { type: "prompt", message: "顺便问一句", streamingBehavior: "steer" },
    ]);
    const queueState = posted.filter((p) => p.kind === "queueState").at(-1);
    assert.ok(queueState, "普通消息应生成排队项");
    assert.deepEqual(
        (queueState.payload as { items: { text: string }[] }).items.map((x) => x.text),
        ["顺便问一句"],
    );
});

test("agent 工作中插扩展命令 → prompt+streamingBehavior，命令立即执行且不留假排队项", async () => {
    const { host, emit, commands, posted } = setup();
    emit({ type: "agent_start" });
    await host.handle({ kind: "prompt", text: "/mode standard" } as never);
    assert.deepEqual(commands, [
        { type: "prompt", message: "/mode standard", streamingBehavior: "steer" },
    ]);
    assert.equal(
        posted.some((p) => p.kind === "queueState"),
        false,
        "handled 的命令不应生成队列项",
    );
});
