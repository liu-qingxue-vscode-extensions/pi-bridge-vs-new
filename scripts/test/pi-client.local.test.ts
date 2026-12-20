/**
 * PiClient 端到端(可选) —— 真的启动 pi 子进程, 用本地模型对话一次
 *
 *   · 带 --no-session(不落盘会话)
 *   · provider / model = local-model / local-model (本机 127.0.0.1:8080)
 *   · 本地模型不可达 → 自动 skip
 *   · 用 --no-extensions --no-tools 屏蔽用户全局扩展(避免审批/开屏噪音干扰测试)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setConfig } from "./vscode-stub.js";
import { vsSettings } from "../../src/vs-settings.js";
import { PiClient } from "../../src/pi/client.js";
import { ChatState } from "../../src/view/chat/state.js";
import { toChatPatch } from "../../src/bridge/format-backend.js";

function canConnect(host: string, port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const s = net.connect(port, host);
        s.setTimeout(1500);
        s.once("connect", () => { s.destroy(); resolve(true); });
        s.once("error", () => { s.destroy(); resolve(false); });
        s.once("timeout", () => { s.destroy(); resolve(false); });
    });
}

test("PiClient + 本地模型: 发一句话 → 收到回复气泡", { timeout: 120_000 }, async (t) => {
    if (!(await canConnect("127.0.0.1", 8080))) {
        t.skip("本地模型 127.0.0.1:8080 不可达, 跳过");
        return;
    }

    // 配置注入: 走真实的自动探测找 pi CLI; 启动参数带上 --no-session + 本地模型
    setConfig("pi-bridge", "piCliPath", "");
    setConfig("pi-bridge", "launchArgs", [
        "--no-session",
        "--no-extensions",
        "--no-tools",
        "--provider", "local-model",
        "--model", "local-model",
    ]);
    vsSettings.refresh();

    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-test-"));
    const pi = new PiClient(cwd);
    const state = new ChatState();

    let resolveDone: () => void = () => {};
    const done = new Promise<void>((resolve) => { resolveDone = resolve; });

    pi.onEvent((event) => {
        toChatPatch(event, (msg) => {
            if (msg.kind !== "patch") return;
            state.apply(msg.payload);
            if (msg.payload.kind === "endBubble") {
                const last = state.snapshot().bubbles.at(-1);
                if (last?.role === "assistant" && last.done) resolveDone();
            }
        });
    });

    try {
        await pi.send({ type: "prompt", message: "只回复两个字：你好" });
        await done;

        const bubbles = state.snapshot().bubbles;
        const user = bubbles.find((b) => b.role === "user");
        const ai = bubbles.filter((b) => b.role === "assistant").at(-1);
        assert.ok(user, "应有用户气泡");
        assert.equal(user?.blocks[0]?.text, "只回复两个字：你好");
        assert.ok(ai, "应有助理气泡");
        assert.equal(ai?.done, true);

        const text = (ai?.blocks ?? [])
            .filter((b) => b.type === "text")
            .map((b) => b.text ?? "")
            .join("");
        assert.ok(text.length > 0, "助理应有文本回复");
        console.log("  [local] 模型回复:", JSON.stringify(text.slice(0, 60)));
    } finally {
        await pi.stop();
        fs.rmSync(cwd, { recursive: true, force: true });
    }
});
