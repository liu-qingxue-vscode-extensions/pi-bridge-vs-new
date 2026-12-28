/**
 * bash 命令摘要单元测试(bridge/cmd-summary.ts)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    bashCallsOfBubbles,
    bashCallsOfMessages,
    extractCommandLines,
    extractCommands,
    pushCmdSummaries,
} from "../../src/bridge/cmd-summary.js";
import type { ReplayMessage } from "../../src/bridge/replay.js";

test("extractCommands: 管道/&& 提取主体命令(去重保序) + 缓存", async () => {
    const a = await extractCommands("cd /tmp && ls -la | head -n 3");
    assert.deepEqual(a, ["cd", "ls", "head"]);
    const b = await extractCommands("cd /tmp && ls -la | head -n 3");
    assert.equal(a, b, "同一条命令应命中缓存(同一个数组引用)");
});

test("extractCommands: 解析失败返回数组不抛", async () => {
    const bad = await extractCommands("if then fi ( ( (");
    assert.ok(Array.isArray(bad));
});

test("extractCommands: heredoc/复杂语法解析失败 → 兜底粗提命令(去掉 heredoc 正文)", async () => {
    const py = "cd /tmp && python3 - <<'EOF'\nimport os\npath = os.getcwd()\nEOF";
    assert.deepEqual(await extractCommands(py), ["cd", "python3"]);

    const cat = "cat > out.txt <<EOF\n只要写文件\nEOF";
    assert.deepEqual(await extractCommands(cat), ["cat"]);

    const assignment = "FOO=1 ls -la | head";
    assert.deepEqual(await extractCommands(assignment), ["ls", "head"]);
});

test("bashCallsOfMessages: 只收 bash 的 toolCall", () => {
    const messages: ReplayMessage[] = [
        {
            role: "assistant",
            content: [
                { type: "text", text: "hi" },
                { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
                { type: "toolCall", id: "c2", name: "read", arguments: { path: "a.ts" } },
                { type: "toolCall", id: "c3", name: "bash", arguments: {} },
                { type: "toolCall", name: "bash", arguments: { command: "no-id" } },
            ],
        },
        { role: "user", content: "hello" },
    ];
    assert.deepEqual(bashCallsOfMessages(messages), [{ callId: "c1", command: "ls" }]);
});

test("bashCallsOfBubbles: 快照工具块里的 bash 调用", () => {
    const bubbles = [
        {
            blocks: [
                { type: "tool" as const, toolName: "bash", toolCallId: "c1", args: { command: "ls" } },
                { type: "tool" as const, toolName: "read", toolCallId: "c2", args: { path: "a" } },
                { type: "tool" as const, toolName: "bash", toolCallId: "c3" },
                { type: "text" as const, text: "x" },
            ],
        },
    ];
    assert.deepEqual(bashCallsOfBubbles(bubbles), [{ callId: "c1", command: "ls" }]);
});

test("pushCmdSummaries: 逐条解析并推 cmdSummary", async () => {
    const posted: Array<{ kind: string; payload: unknown }> = [];
    await pushCmdSummaries(
        [{ callId: "c1", command: "ls | grep foo" }],
        (kind, payload) => posted.push({ kind, payload }),
    );
    assert.deepEqual(posted, [
        {
            kind: "cmdSummary",
            payload: {
                callId: "c1",
                commands: ["ls", "grep"],
                commandLines: ["ls | grep foo"],
            },
        },
    ]);
});

test("extractCommandLines: 用 AST 把命令切成逐句展示行（&&/||/管道/分号）", async () => {
    assert.deepEqual(await extractCommandLines("echo a && echo b || echo c"), [
        "echo a &&",
        "echo b ||",
        "echo c",
    ]);
    assert.deepEqual(await extractCommandLines("ls | grep foo; pwd"), [
        "ls | grep foo;",
        "pwd",
    ]);
    const py = "python3 - <<'EOF'\nprint(1)\nEOF";
    assert.deepEqual(await extractCommandLines(py), ["python3 - <<'EOF'", "print(1)", "EOF"]);
});
