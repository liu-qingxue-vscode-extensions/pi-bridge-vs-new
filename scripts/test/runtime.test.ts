/**
 * Runtime 框架单元测试:
 *   · policy 矩阵(动作 × 相位)
 *   · AgentRuntime 事实归约 / 中断闸门 / 等待原语 / 会话替换与进程退出
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { decideIntent, type GuardedAction } from "../../src/runtime/policy.js";
import { AgentRuntime } from "../../src/runtime/agent-runtime.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";

const ACTIONS: GuardedAction[] = [
    "prompt",
    "compact",
    "switchSession",
    "newSession",
    "branch",
    "reloadPi",
    "changeCwd",
];

function facts(agent: "idle" | "running", compaction: "idle" | "compacting", transport: "ready" | "reloading" = "ready") {
    return { agent, compaction, transport };
}

test("policy: 空闲全允许; pi 重启中全拒绝", () => {
    for (const a of ACTIONS) {
        assert.equal(decideIntent(a, facts("idle", "idle")).kind, "allow", `${a} idle 应允许`);
        assert.equal(
            decideIntent(a, facts("idle", "idle", "reloading")).kind,
            "reject",
            `${a} 重启中应拒绝`,
        );
    }
});

test("policy: agent 运行时 prompt 允许(转 steer), 其余破坏性动作需确认", () => {
    assert.equal(decideIntent("prompt", facts("running", "idle")).kind, "allow");
    for (const a of ACTIONS.filter((x) => x !== "prompt")) {
        const d = decideIntent(a, facts("running", "idle"));
        assert.equal(d.kind, "confirm");
        if (d.kind !== "confirm") return;
        assert.match(d.title, /AI 正在工作/);
        assert.ok(d.confirmLabel.length > 0);
    }
});

test("policy: 压缩中 → 所有动作(含 prompt/compact)都要确认中断压缩", () => {
    for (const a of ACTIONS) {
        const d = decideIntent(a, facts("idle", "compacting"));
        assert.equal(d.kind, "confirm", `${a} 压缩中应确认`);
        if (d.kind !== "confirm") return;
        assert.match(d.title, /正在压缩上下文/, `${a} 标题要说明压缩中`);
    }
    const compactAgain = decideIntent("compact", facts("idle", "compacting"));
    assert.equal(compactAgain.kind, "confirm");
    if (compactAgain.kind === "confirm") assert.equal(compactAgain.confirmLabel, "中断并压缩");
});

test("policy: agent + 压缩同时在跑 → 标题说明两者", () => {
    const d = decideIntent("switchSession", facts("running", "compacting"));
    assert.equal(d.kind, "confirm");
    if (d.kind === "confirm") assert.match(d.title, /正在工作并正在压缩/);
});

function makeFakePi() {
    const listeners = new Set<(e: PiAllEvent) => void>();
    const commands: Array<{ type: string }> = [];
    return {
        commands,
        emit(ev: unknown) {
            for (const h of [...listeners]) h(ev as PiAllEvent);
        },
        onEvent(h: (e: PiAllEvent) => void) {
            listeners.add(h);
            return () => {
                listeners.delete(h);
            };
        },
        async send(cmd: { type: string }) {
            commands.push(cmd);
            if (cmd.type === "abort") {
                // 模拟 pi: abort 会取消压缩并回执
                this.emit({ type: "compaction_end", reason: "manual", result: undefined, aborted: true, willRetry: false });
            }
            const resp = { type: "response", command: cmd.type, success: true, data: {} };
            this.emit(resp); // 真实 PiClient 会先把回执作为事件广播
            return resp;
        },
    };
}

function setup(confirmAnswer = true) {
    const pi = makeFakePi();
    const confirms: Array<{ title: string }> = [];
    const warns: string[] = [];
    const runtime = new AgentRuntime({
        pi: pi as never,
        confirm: async (opts) => {
            confirms.push({ title: opts.title });
            return confirmAnswer;
        },
        warn: (m) => warns.push(m),
    });
    return { pi, runtime, confirms, warns };
}

test("AgentRuntime: 事件归约 agent/compaction/响应/退出", () => {
    const { pi, runtime } = setup();
    pi.emit({ type: "agent_start" });
    assert.equal(runtime.getFacts().agent, "running");
    pi.emit({ type: "agent_settled", aborted: false });
    assert.equal(runtime.getFacts().agent, "idle");

    pi.emit({ type: "compaction_start", reason: "manual" });
    assert.equal(runtime.getFacts().compaction, "compacting");
    pi.emit({ type: "compaction_end", reason: "manual", result: undefined, aborted: false, willRetry: false });
    assert.equal(runtime.getFacts().compaction, "idle");

    // 会话替换回执 → 活跃事实归零
    pi.emit({ type: "compaction_start", reason: "manual" });
    pi.emit({ type: "agent_start" });
    pi.emit({ type: "response", command: "switch_session", success: true, data: { cancelled: false } });
    assert.deepEqual(runtime.getFacts(), facts("idle", "idle"));

    // 取消的切换不算替换
    pi.emit({ type: "agent_start" });
    pi.emit({ type: "response", command: "switch_session", success: true, data: { cancelled: true } });
    assert.equal(runtime.getFacts().agent, "running");

    // 进程退出 → 归零
    pi.emit({ type: "pi_exit", code: 1, signal: null });
    assert.deepEqual(runtime.getFacts(), facts("idle", "idle"));
});

test("AgentRuntime.guard: 空闲直接执行; 确认取消不执行; 确认后先 abort 再执行", async () => {
    // 空闲
    {
        const { pi, runtime, confirms, warns } = setup();
        let ran = 0;
        const out = await runtime.guard("switchSession", async () => {
            ran += 1;
            return 1;
        });
        assert.deepEqual(out, { status: "done", value: 1 });
        assert.equal(ran, 1);
        assert.equal(confirms.length, 0);
        assert.equal(pi.commands.length, 0);
        assert.equal(warns.length, 0);
    }
    // 忙 + 取消
    {
        const { pi, runtime, confirms } = setup(false);
        pi.emit({ type: "agent_start" });
        let ran = 0;
        const out = await runtime.guard("switchSession", async () => {
            ran += 1;
        });
        assert.deepEqual(out, { status: "cancelled" });
        assert.equal(ran, 0);
        assert.equal(confirms.length, 1);
        assert.equal(pi.commands.length, 0);
    }
    // 忙 + 确认 → 先 abort 并等空闲, 再执行
    {
        const { pi, runtime } = setup(true);
        pi.emit({ type: "agent_start" });
        const order: string[] = [];
        const out = await runtime.guard("newSession", async () => {
            order.push("run");
            return "ok";
        });
        assert.deepEqual(out, { status: "done", value: "ok" });
        assert.deepEqual(pi.commands.map((c) => c.type), ["abort"]);
        assert.deepEqual(order, ["run"]);
        assert.equal(runtime.getFacts().agent, "idle");
    }
});

test("AgentRuntime.guard: 压缩中确认 → abort 取消压缩并等 compaction_end, 再执行", async () => {
    const pi = makeFakePi();
    const runtime = new AgentRuntime({ pi: pi as never, confirm: async () => true, warn: () => {} });
    pi.emit({ type: "compaction_start", reason: "manual" });
    let ran = false;
    await runtime.guard("compact", async () => {
        ran = true;
    });
    assert.equal(ran, true);
    assert.deepEqual(pi.commands.map((c) => c.type), ["abort"]);
    assert.equal(runtime.getFacts().compaction, "idle");
});

test("AgentRuntime.guard: 重启中 → 拒绝并提示", async () => {
    const { runtime, warns } = setup();
    let ran = 0;
    await runtime.duringReload(async () => {
        const out = await runtime.guard("switchSession", async () => {
            ran += 1;
        });
        assert.equal(out.status, "rejected");
    });
    assert.equal(ran, 0);
    assert.equal(warns.length, 1);
    assert.equal(runtime.getFacts().transport, "ready");
});

test("AgentRuntime: whenAgentIdle 事件驱动等待", async () => {
    const { pi, runtime } = setup();
    pi.emit({ type: "agent_start" });
    let resolved = false;
    const p = runtime.whenAgentIdle().then(() => {
        resolved = true;
    });
    await Promise.resolve();
    assert.equal(resolved, false, "还没 settled 不能提前 resolve");
    pi.emit({ type: "agent_settled", aborted: false });
    await p;
    assert.equal(resolved, true);
});
