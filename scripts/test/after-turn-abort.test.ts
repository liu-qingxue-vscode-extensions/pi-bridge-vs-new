/**
 * AfterTurnAbort：交互页“本轮交互提交后立即中断”的时机测试
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AfterTurnAbort } from "../../src/view/chat/after-turn-abort.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";

function setup(agent: "running" | "idle" = "running") {
    let aborts = 0;
    const runtime = { getFacts: () => ({ agent, compaction: "idle", transport: "ready" }) } as never;
    const ctrl = new AfterTurnAbort({
        runtime,
        abort: () => {
            aborts += 1;
        },
    });
    const emit = (ev: unknown): void => ctrl.onEvent(ev as PiAllEvent);
    return { ctrl, emit, aborts: () => aborts };
}

test("AfterTurnAbort: 交互发生在工具执行中 → 等该工具执行完再中断", () => {
    const { ctrl, emit, aborts } = setup();
    emit({ type: "tool_execution_start", toolCallId: "c1", toolName: "bash", args: {} });
    ctrl.arm();
    assert.equal(aborts(), 0, "登记时不能立刻中断工具");
    emit({ type: "tool_execution_end", toolCallId: "c1", toolName: "bash", result: {}, isError: false });
    assert.equal(aborts(), 1);
    emit({ type: "turn_end", message: {}, toolResults: [] });
    assert.equal(aborts(), 1, "已经触发过不应重复中断");
});

test("AfterTurnAbort: 多个并行工具 → 全部结束后才中断", () => {
    const { ctrl, emit, aborts } = setup();
    emit({ type: "tool_execution_start", toolCallId: "c1", toolName: "a", args: {} });
    emit({ type: "tool_execution_start", toolCallId: "c2", toolName: "b", args: {} });
    ctrl.arm();
    emit({ type: "tool_execution_end", toolCallId: "c1", toolName: "a", result: {}, isError: false });
    assert.equal(aborts(), 0);
    emit({ type: "tool_execution_end", toolCallId: "c2", toolName: "b", result: {}, isError: false });
    assert.equal(aborts(), 1);
});

test("AfterTurnAbort: 没有工具交互 → turn_end 时中断；agent_settled 先到则取消", () => {
    const { ctrl, emit, aborts } = setup();
    ctrl.arm();
    emit({ type: "turn_end", message: {}, toolResults: [] });
    assert.equal(aborts(), 1);

    const second = setup();
    second.ctrl.arm();
    second.emit({ type: "agent_settled", aborted: false });
    second.emit({ type: "turn_end", message: {}, toolResults: [] });
    assert.equal(second.aborts(), 0, "本轮自然结束后不应再中断");
});

test("AfterTurnAbort: 当前没有运行中的任务时忽略登记", () => {
    const { ctrl, emit, aborts } = setup("idle");
    ctrl.arm();
    emit({ type: "turn_end", message: {}, toolResults: [] });
    assert.equal(aborts(), 0);
});
