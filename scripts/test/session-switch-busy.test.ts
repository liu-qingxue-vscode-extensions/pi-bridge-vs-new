/**
 * 会话切换的统一中断闸门(SessionActions.switchTo):
 *   · AI 工作中: 弹确认; 取消 → 什么都不动; 确认 → abort 等空闲再切
 *   · 压缩中: 同样确认, 确认后 abort 取消压缩(pi 的 abort 会 abortCompaction)
 *   · 空闲: 不弹窗, 直接切
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSessionActions } from "../../src/view/session/actions.js";
import { ChatState } from "../../src/view/chat/state.js";
import { AgentRuntime } from "../../src/runtime/agent-runtime.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";

const TARGET = "/tmp/sessions/target.jsonl";

let listeners = new Set<(e: PiAllEvent) => void>();
let commands: Array<{ type: string }> = [];
let pending: string | null = null;
let replayCount = 0;
let closeCount = 0;
let confirmAnswer = true;
let confirmCalls: Array<{ title: string }> = [];
let warns: string[] = [];
let started = true;
let pendingApplied = 0;
let clearedCurrent = 0;

function emit(ev: unknown): void {
    for (const h of [...listeners]) h(ev as PiAllEvent);
}

const fakePi = {
    onEvent(h: (e: PiAllEvent) => void) {
        listeners.add(h);
        return () => {
            listeners.delete(h);
        };
    },
    async send(cmd: { type: string }) {
        commands.push(cmd);
        if (cmd.type === "abort") {
            emit({ type: "compaction_end", reason: "manual", result: undefined, aborted: true, willRetry: false });
            emit({ type: "agent_settled", aborted: true });
        }
        return { type: "response", command: cmd.type, success: true, data: {} };
    },
    getCwd: () => "/tmp",
    isStarted: () => started,
};

const runtime = new AgentRuntime({
    pi: fakePi,
    confirm: async (opts) => {
        confirmCalls.push({ title: opts.title });
        return confirmAnswer;
    },
    warn: (m) => warns.push(m),
});

const chatState = new ChatState();
const fakeStore = {
    async listEntries() {
        return [
            { path: TARGET, id: "s1", cwd: "/tmp", cwdKey: "/tmp/x", createdAt: 1, name: "目标会话" },
        ];
    },
};

const actions = createSessionActions({
    pi: fakePi as never,
    sessionStore: fakeStore as never,
    chatState,
    postChat: () => {},
    postPanel: () => {},
    showPanel: () => {},
    closePanelAfterAction: () => {
        closeCount += 1;
    },
    replay: async () => {
        replayCount += 1;
    },
    pushTitle: async () => {},
    clearCurrent: () => {
        clearedCurrent += 1;
    },
    runtime,
    applyPendingSession: async () => {
        pendingApplied += 1;
    },
    setPendingSession: (p) => {
        pending = p;
    },
    showFullHistory: () => {},
});

test.beforeEach(() => {
    // 归位活跃事实(同一个 runtime 贯穿测试)
    emit({ type: "agent_settled", aborted: false });
    emit({ type: "compaction_end", reason: "manual", result: undefined, aborted: true, willRetry: false });
    commands = [];
    pending = null;
    replayCount = 0;
    closeCount = 0;
    confirmAnswer = true;
    confirmCalls = [];
    warns = [];
    started = true;
    pendingApplied = 0;
    clearedCurrent = 0;
});

test("AI 工作中 + 用户取消确认 → 不中断也不切换", async () => {
    emit({ type: "agent_start" });
    confirmAnswer = false;
    await actions.switchTo(TARGET);
    assert.equal(confirmCalls.length, 1, "应弹一次确认");
    assert.match(confirmCalls[0].title, /AI 正在工作/);
    assert.equal(commands.length, 0, "取消不能发 abort");
    assert.equal(pending, null, "不能设置待生效会话");
    assert.equal(replayCount, 0);
    assert.equal(closeCount, 0);
});

test("AI 工作中 + 确认 → 先 abort 再切换", async () => {
    emit({ type: "agent_start" });
    confirmAnswer = true;
    await actions.switchTo(TARGET);
    assert.deepEqual(commands.map((c) => c.type), ["abort"]);
    assert.equal(pending, TARGET);
    assert.equal(replayCount, 1);
    assert.equal(closeCount, 1);
});

test("压缩中 + 确认 → abort 取消压缩后再切换", async () => {
    emit({ type: "compaction_start", reason: "manual" });
    confirmAnswer = true;
    await actions.switchTo(TARGET);
    assert.equal(confirmCalls.length, 1);
    assert.match(confirmCalls[0].title, /正在压缩上下文/);
    assert.deepEqual(commands.map((c) => c.type), ["abort"]);
    assert.equal(runtime.getFacts().compaction, "idle");
    assert.equal(pending, TARGET);
    assert.equal(replayCount, 1);
});

test("AI 不忙 → 不弹确认, 不发 abort, 直接切换", async () => {
    await actions.switchTo(TARGET);
    assert.equal(confirmCalls.length, 0);
    assert.equal(commands.length, 0);
    assert.equal(pending, TARGET);
    assert.equal(replayCount, 1);
});

test("pi 未启动时新建会话: 不发 RPC(保持懒启动), 只清界面", async () => {
    started = false;
    await actions.newSession();
    assert.equal(commands.length, 0, "不能为了新建启动 pi");
    assert.equal(clearedCurrent, 1);
    assert.equal(pendingApplied, 0);
    assert.equal(closeCount, 1);
});
