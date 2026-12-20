/**
 * SessionStore 单元测试 —— 会话名读取(回归: 尾巴 16KB 法读不到长会话里的名字)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionStore } from "../../src/pi/session-store.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-session-store-test-"));
const projectDir = path.join(root, "--tmp-proj--");
fs.mkdirSync(projectDir, { recursive: true });

const cwd = "/tmp/proj";

function writeSession(
    fileBase: string,
    lines: Array<Record<string, unknown>>,
): string {
    const file = path.join(projectDir, fileBase);
    const header = { type: "session", id: "s-" + fileBase, cwd };
    fs.writeFileSync(
        file,
        [header, ...lines].map((o) => JSON.stringify(o)).join("\n") + "\n",
        "utf8",
    );
    return file;
}

const MSG_USER = { type: "message", id: "mu", message: { role: "user", content: "hi" } };
const MSG_AI = { type: "message", id: "ma", message: { role: "assistant", content: "ok" } };

// ① 名字在文件很前面(后面塞 > 32KB 的对话) → 尾巴 16KB 法必然读不到
const bigAssist = {
    type: "message",
    id: "mbig",
    message: { role: "assistant", content: "x".repeat(40000), stopReason: "stop" },
};
const fileFarName = writeSession(
    "2026-01-01T00-00-00-000Z_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl",
    [
        { type: "session_info", id: "i1", name: "名字在很远的地方" },
        MSG_USER,
        bigAssist,
        MSG_AI,
        MSG_USER,
    ],
);

// ② 改名两次 → 取最新的
const fileRenamed = writeSession(
    "2026-01-02T00-00-00-000Z_bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jsonl",
    [
        { type: "session_info", id: "i1", name: "旧名" },
        MSG_USER,
        { type: "session_info", id: "i2", name: "新名" },
    ],
);

// ③ 最后一个 session_info 清空名字(没 name 字段) → undefined
const fileCleared = writeSession(
    "2026-01-03T00-00-00-000Z_cccccccc-cccc-cccc-cccc-cccccccccccc.jsonl",
    [
        { type: "session_info", id: "i1", name: "有过名字" },
        MSG_USER,
        { type: "session_info", id: "i2" },
    ],
);

// ④ 坏文件:首行不是 session 元数据
const fileBroken = path.join(
    projectDir,
    "2026-01-04T00-00-00-000Z_dddddddd-dddd-dddd-dddd-dddddddddddd.jsonl",
);
fs.writeFileSync(fileBroken, JSON.stringify({ type: "not_a_session" }) + "\n", "utf8");

const fakeContext = {
    globalState: { get: () => undefined, update: async () => {} },
};

const store = new SessionStore(fakeContext as never);
store.setRoot(root);

test("refresh: 长会话里很靠前的名字也能读到(回归)", async () => {
    const stat = await store.refresh();
    assert.equal(stat.total, 4);
    assert.equal(stat.named, 2, "farName + renamed 有名字");
    assert.equal(stat.broken, 1, "只有坏文件 broken");

    assert.equal(await store.findName(fileFarName), "名字在很远的地方");
    assert.equal(await store.findName(fileRenamed), "新名", "取最新一次改名");
    assert.equal(await store.findName(fileCleared), undefined, "被显式清空");
});

test("listEntries: 名字/轮次/异常都从缓存带出", async () => {
    const entries = await store.listEntries();
    const byPath = new Map(entries.map((e) => [e.path, e]));

    const far = byPath.get(fileFarName);
    assert.ok(far);
    assert.equal(far?.name, "名字在很远的地方");
    assert.equal(far?.turns, 2, "用户消息 2 条");
    assert.equal(far?.broken, undefined);

    const broken = byPath.get(fileBroken);
    assert.ok(broken?.broken, "坏文件应标 broken");

    // 读全文回写缓存(打开会话时顺手做的那种)
    store.updateFromFullRead(fileCleared, { name: "回写的新名字", turns: 3 });
    assert.equal(await store.findName(fileCleared), "回写的新名字");
});

test.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
});
