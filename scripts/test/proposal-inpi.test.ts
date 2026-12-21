/**
 * in-pi 单提案工具测试：模型直接调用 vs_propose → appendEntry + terminate:true
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import registerInPi from "../../src/in-pi/index.js";
import { PROPOSAL_ENTRY_CUSTOM_TYPE, parseProposalPayload } from "../../src/bridge/proposal.js";

interface ToolResult {
    content: { type: string; text: string }[];
    details: unknown;
    isError?: boolean;
    terminate?: boolean;
}

interface RegisteredTool {
    name: string;
    execute: (
        callId: string,
        params: unknown,
        signal: unknown,
        onUpdate: unknown,
        ctx: unknown,
    ) => Promise<ToolResult>;
}

function setup(): {
    tools: Map<string, RegisteredTool>;
    entries: Array<{ customType: string; data: unknown }>;
} {
    const tools = new Map<string, RegisteredTool>();
    const entries: Array<{ customType: string; data: unknown }> = [];
    const pi = {
        on() {
            return () => {};
        },
        registerTool(tool: RegisteredTool) {
            tools.set(tool.name, tool);
        },
        appendEntry(customType: string, data: unknown) {
            entries.push({ customType, data });
        },
    };
    registerInPi(pi as never);
    return { tools, entries };
}

test("vs_propose 直接注册给模型：成功生成提案条目, 且结果带 terminate:true 精确停下", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-test-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "line1\nline2\nline3\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const tool = tools.get("vs_propose");
        assert.ok(tool, "应直接注册 vs_propose");

        const res = await tool.execute(
            "call1",
            { file: "a.ts", startLine: 2, endLine: 2, newText: "LINE2", explanation: "改第二行" },
            undefined,
            undefined,
            {},
        );
        assert.notEqual(res.isError, true);
        assert.equal(res.terminate, true, "成功结果必须带 terminate:true 让本批次停止");
        assert.equal(entries.length, 1);
        assert.equal(entries[0].customType, PROPOSAL_ENTRY_CUSTOM_TYPE);
        const p = parseProposalPayload(entries[0].data);
        assert.ok(p);
        assert.equal(p?.file, "a.ts");
        assert.equal(p?.startLine, 2);
        assert.equal(p?.endLine, 2);
        assert.equal(p?.oldText, "line2");
        assert.equal(p?.newText, "LINE2");
        assert.equal(p?.explanation, "改第二行");
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("vs_propose 参数错误: 返回错误, 不创建提案, 不带 terminate", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-test2-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "a\nb\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const tool = tools.get("vs_propose");
        assert.ok(tool);
        const bad = await tool.execute(
            "call2",
            { file: "a.ts", startLine: 9, newText: "x", explanation: "why" },
            undefined,
            undefined,
            {},
        );
        assert.equal(bad.isError, true);
        assert.notEqual(bad.terminate, true);
        assert.equal(entries.length, 0);

        const abs = await tool.execute(
            "call3",
            { file: "/etc/passwd", startLine: 1, newText: "x", explanation: "why" },
            undefined,
            undefined,
            {},
        );
        assert.equal(abs.isError, true);
        assert.equal(entries.length, 0);
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
