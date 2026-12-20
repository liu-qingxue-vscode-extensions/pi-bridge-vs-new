/**
 * ChatStatus 单元测试: 去重只用于事件, webview 重建(force)必须重发 modelInfo
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChatStatus } from "../../src/view/chat/status.js";
import { resetConfig } from "./vscode-stub.js";

const posted: Array<{ kind: string; payload: unknown }> = [];
let snapshot: unknown = {
    model: { id: "m1", provider: "p1" },
    thinkingLevel: "high",
    sessionFile: undefined,
};
const fakePi = { getStateSnapshot: () => snapshot };
const status = new ChatStatus(fakePi as never, (kind, payload) =>
    posted.push({ kind, payload }),
);

test("syncFromPi: 首次推; 再调去重; force=true 必推", () => {
    posted.length = 0;
    assert.equal(status.syncFromPi(), true);
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0], {
        kind: "modelInfo",
        payload: { model: "m1", provider: "p1", thinkingLevel: "high" },
    });

    status.syncFromPi();
    assert.equal(posted.length, 1, "值没变 → 去重");

    status.syncFromPi(true);
    assert.equal(posted.length, 2, "webview 重建 force → 必须重发");

    snapshot = { model: { id: "m2", provider: "p2" }, thinkingLevel: "low" };
    status.syncFromPi();
    assert.equal(posted.length, 3);
    assert.deepEqual(posted.at(-1), {
        kind: "modelInfo",
        payload: { model: "m2", provider: "p2", thinkingLevel: "low" },
    });
});

test("pushDefaults: 读 settings.json 默认值; force 也会重发", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-chat-status-"));
    const oldEnv = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = tmpDir;
    resetConfig();
    fs.writeFileSync(
        path.join(tmpDir, "settings.json"),
        JSON.stringify({
            defaultProvider: "local-model",
            defaultModel: "local-model",
            defaultThinkingLevel: "high",
        }),
    );
    snapshot = null;
    posted.length = 0;
    const s2 = new ChatStatus(fakePi as never, (kind, payload) =>
        posted.push({ kind, payload }),
    );
    assert.equal(s2.syncFromPi(), false, "没有快照 → false");
    s2.pushDefaults();
    assert.deepEqual(posted.at(-1), {
        kind: "modelInfo",
        payload: { model: "local-model", provider: "local-model", thinkingLevel: "high" },
    });
    s2.pushDefaults();
    assert.equal(posted.length, 1, "去重");
    s2.pushDefaults(true);
    assert.equal(posted.length, 2, "force 重发");

    if (oldEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
