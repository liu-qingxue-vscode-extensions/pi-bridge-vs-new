/**
 * 切换会话时 AI 正在工作的处理:
 *   · 弹模态警告(说明会中断当前对话)
 *   · 取消 → 什么都不做(不 abort / 不切 / 不关面板)
 *   · 确认 → 先 abort + 等本轮结束, 再切会话
 *   · 不忙 → 不弹窗, 直接切
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSessionActions } from "../../src/view/session/actions.js";
import { ChatState } from "../../src/view/chat/state.js";
import {
    clearMessages,
    getWarnMessages,
    resetConfig,
    setWarningAnswer,
} from "./vscode-stub.js";

const TARGET = "/tmp/sessions/target.jsonl";
let busy = false;
let commands: Array<{ type: string }> = [];
let pending: string | null = null;
let replayCount = 0;
let closeCount = 0;
let chatPosted: Array<{ kind: string; payload?: unknown }> = [];

const chatState = new ChatState();

const fakePi = {
    async send(cmd: { type: string }) {
        commands.push(cmd);
        if (cmd.type === "abort") busy = false; // 模拟 agent_settled 把 busy 翻回去
        return { success: true, command: cmd.type, data: {} };
    },
    getCwd: () => "/tmp",
    isStarted: () => false,
};

const fakeStore = {
    async listEntries() {
        return [
            { path: TARGET, id: "s1", cwd: "/tmp", cwdKey: "/tmp/x", createdAt: 1, name: "目标会话" },
        ];
    },
    setPendingSession(p: string | null) {
        pending = p;
    },
};

const actions = createSessionActions({
    pi: fakePi as never,
    sessionStore: fakeStore as never,
    chatState,
    postChat: (kind, payload) => chatPosted.push({ kind, payload }),
    postPanel: () => {},
    showPanel: () => {},
    closePanelAfterAction: () => {
        closeCount += 1;
    },
    replay: async () => {
        replayCount += 1;
    },
    pushTitle: async () => {},
    clearCurrent: () => {},
    isAgentBusy: () => busy,
    setPendingSession: (p) => {
        pending = p;
    },
    showFullHistory: () => {},
});

test.beforeEach(() => {
    busy = false;
    commands = [];
    pending = null;
    replayCount = 0;
    closeCount = 0;
    chatPosted = [];
    resetConfig();
    clearMessages();
    setWarningAnswer(undefined);
});

test("AI 工作中 + 用户取消警告 → 不中断也不切换", async () => {
    busy = true;
    await actions.switchTo(TARGET);
    assert.equal(commands.length, 0, "不能发 abort");
    assert.equal(pending, null, "不能设置待生效会话");
    assert.equal(replayCount, 0, "不能重放目标会话");
    assert.equal(closeCount, 0, "取消时面板也别关");
    assert.equal(getWarnMessages().length, 1, "应该弹一次模态警告");
});

test("AI 工作中 + 确认 → 先 abort(等空闲) 再切换", async () => {
    busy = true;
    setWarningAnswer("中断并切换");
    await actions.switchTo(TARGET);
    assert.deepEqual(commands, [{ type: "abort" }], "先发 abort");
    assert.equal(pending, TARGET, "再设置待生效会话");
    assert.equal(replayCount, 1, "重放目标会话");
    assert.equal(closeCount, 1, "确认后关闭面板");
    assert.ok(chatPosted.some((x) => x.kind === "snapshot"));
    assert.ok(chatPosted.some((x) => x.kind === "cwd"));
});

test("AI 不忙 → 不弹警告, 不发 abort, 直接切换", async () => {
    busy = false;
    await actions.switchTo(TARGET);
    assert.equal(getWarnMessages().length, 0, "不忙不该弹窗");
    assert.equal(commands.length, 0, "不忙不该 abort");
    assert.equal(pending, TARGET);
    assert.equal(replayCount, 1);
});
