/**
 * SessionController 单元测试 —— replay(读会话文件路径) / pushTitle(改名直推)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionController } from "../../src/view/session/controller.js";
import { PiClient } from "../../src/pi/client.js";
import { ChatState } from "../../src/view/chat/state.js";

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
const chatState = new ChatState();
const posted: Array<{ kind: string; payload?: unknown }> = [];
const controller = new SessionController({
    extensionUri: { fsPath: tmpDir } as never,
    context: fakeContext as never,
    pi,
    chatState,
    postChat: (kind, payload) => posted.push({ kind, payload }),
    focusChatInput: () => {},
    showPanel: () => {},
});

test("replay(读文件) → ChatState 还原气泡", async () => {
    await controller.replay(sessionFile);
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

test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
