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
    const commands: Array<{ type: string; message?: string }> = [];
    const posted: Array<{ kind: string; payload?: unknown }> = [];
    const pi = {
        onEvent(h: (e: PiAllEvent) => void) {
            listeners.add(h);
            return () => {
                listeners.delete(h);
            };
        },
        async send(cmd: { type: string; message?: string }) {
            commands.push(cmd);
            if (cmd.type === "clear_queue") {
                return {
                    type: "response",
                    command: "clear_queue",
                    success: true,
                    data: { steering: [], followUp: [] },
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

test("agent 工作中发消息 → 用户输入走 steer（队列由 queue_update 驱动渲染）", async () => {
    const { host, emit, commands } = setup();
    emit({ type: "agent_start" });
    await host.handle({ kind: "prompt", text: "顺便问一句" } as never);
    assert.deepEqual(commands, [{ type: "steer", message: "顺便问一句" }]);
});
