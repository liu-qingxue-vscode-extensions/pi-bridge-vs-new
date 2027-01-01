/**
 * in-pi 工具测试：
 *   · vs_propose_single 是普通工具：appendEntry 但不 terminate（继续本轮）
 *   · vs_pause 包装目标工具：成功后 terminate:true 暂停；失败不暂停
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import registerInPi, { PAUSE_TOOL_NAME } from "../../src/in-pi/index.js";
import {
    PROPOSAL_DECISION_CUSTOM_TYPE,
    PROPOSAL_DECISION_INTERNAL_PREFIX,
    PROPOSAL_ENTRY_CUSTOM_TYPE,
    parseProposalPayload,
} from "../../src/bridge/proposal.js";

interface ToolResult {
    content: { type: string; text?: string }[];
    details: unknown;
    isError?: boolean;
    terminate?: boolean;
}

interface RegisteredTool {
    name: string;
    description?: string;
    promptSnippet?: string;
    promptGuidelines?: string[];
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
    handlers: Map<string, (event: unknown, ctx: unknown) => unknown>;
    sent: Array<{ message: Record<string, unknown>; options?: Record<string, unknown> }>;
} {
    const tools = new Map<string, RegisteredTool>();
    const entries: Array<{ customType: string; data: unknown }> = [];
    const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
    const sent: Array<{ message: Record<string, unknown>; options?: Record<string, unknown> }> = [];
    const pi = {
        on(event: string, handler: (event: unknown, ctx: unknown) => unknown) {
            handlers.set(event, handler);
            return () => {};
        },
        registerTool(tool: RegisteredTool) {
            tools.set(tool.name, tool);
        },
        appendEntry(customType: string, data: unknown) {
            entries.push({ customType, data });
        },
        sendMessage(message: Record<string, unknown>, options?: Record<string, unknown>) {
            sent.push({ message, options });
        },
        registerCommand() {},
    };
    registerInPi(pi as never);
    return { tools, entries, handlers, sent };
}

test("vs_propose_single 文字描述：明确三类适用场景，且不引导默认使用", () => {
    const { tools } = setup();
    const tool = tools.get("vs_propose_single");
    assert.ok(tool);
    const text = [
        tool.description ?? "",
        tool.promptSnippet ?? "",
        ...(tool.promptGuidelines ?? []),
    ].join("\n");
    assert.match(text, /用户明确要求/);
    assert.match(text, /慢而精/);
    assert.match(text, /学习/);
    assert.match(text, /不是默认修改方式/);
    assert.match(text, /不要主动把所有修改都做成提案/);
});

test("vs_propose_single 直接注册给模型：成功生成提案条目, 但不带 terminate（不暂停）", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-test-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "line1\nline2\nline3\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const tool = tools.get("vs_propose_single");
        assert.ok(tool, "应直接注册 vs_propose_single");

        const res = await tool.execute(
            "call1",
            { file: "a.ts", startLine: 2, endLine: 2, newText: "LINE2", explanation: "改第二行" },
            undefined,
            undefined,
            {},
        );
        assert.notEqual(res.isError, true);
        assert.notEqual(res.terminate, true, "直接调用提案工具不应暂停本轮");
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
        const details = res.details as { mode?: string; file?: string; patch?: string | null };
        assert.equal(details.mode, "edit");
        assert.equal(details.file, "a.ts");
        assert.match(details.patch ?? "", /@@ -2,1 \+2,1 @@/);
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("vs_propose_single 用 oldText 定位现有文件：唯一匹配成功，重复/缺失/混用报错", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-text-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "line1\nline2\nline3\n", "utf8");
    fs.writeFileSync(path.join(tmp, "dup.ts"), "x\nx\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const tool = tools.get("vs_propose_single");
        assert.ok(tool);

        const okRes = await tool.execute(
            "text1",
            { file: "a.ts", oldText: "line2", newText: "LINE2", explanation: "按原文替换" },
            undefined,
            undefined,
            {},
        );
        assert.notEqual(okRes.isError, true);
        assert.equal(entries.length, 1);
        const p = parseProposalPayload(entries[0].data);
        assert.equal(p?.locate, "text");
        assert.equal(p?.oldText, "line2");
        assert.equal(p?.startLine, 2);
        assert.equal(p?.endLine, 2);
        assert.equal(p?.newText, "LINE2");

        const dup = await tool.execute(
            "text2",
            { file: "dup.ts", oldText: "x", newText: "y", explanation: "歧义" },
            undefined,
            undefined,
            {},
        );
        assert.equal(dup.isError, true);
        assert.match(String(dup.content[0]?.text ?? ""), /匹配到 2 处/);
        assert.equal(entries.length, 1);

        const missing = await tool.execute(
            "text3",
            { file: "a.ts", oldText: "no-such", newText: "y", explanation: "缺失" },
            undefined,
            undefined,
            {},
        );
        assert.equal(missing.isError, true);
        assert.match(String(missing.content[0]?.text ?? ""), /找不到/);

        const mixed = await tool.execute(
            "text4",
            { file: "a.ts", oldText: "line1", startLine: 1, newText: "x", explanation: "混用" },
            undefined,
            undefined,
            {},
        );
        assert.equal(mixed.isError, true);
        assert.match(String(mixed.content[0]?.text ?? ""), /二选一/);
        assert.equal(entries.length, 1);
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("vs_propose_single 自动识别不存在的文件为新建文件提案（无需 mode/startLine）", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-create-"));
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const tool = tools.get("vs_propose_single");
        assert.ok(tool);
        const res = await tool.execute(
            "create1",
            { file: "new-dir/new.ts", newText: "export const x = 1;\n", explanation: "新建文件" },
            undefined,
            undefined,
            {},
        );
        assert.notEqual(res.isError, true);
        assert.equal(entries.length, 1);
        const p = parseProposalPayload(entries[0].data);
        assert.ok(p);
        assert.equal(p?.mode, "create");
        assert.equal(p?.file, "new-dir/new.ts");
        assert.equal(p?.oldText, "");
        assert.equal(p?.newText, "export const x = 1;\n");
        assert.equal(fs.existsSync(path.join(tmp, "new-dir/new.ts")), false, "in-pi 只提交提案，不直接写盘");
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("vs_propose_single 新文件提示：已有文件不传 startLine 报错；路径越界报错", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-create-err-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "a\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const tool = tools.get("vs_propose_single");
        assert.ok(tool);
        const noStart = await tool.execute(
            "edit1",
            { file: "a.ts", newText: "x", explanation: "why" },
            undefined,
            undefined,
            {},
        );
        assert.equal(noStart.isError, true);
        assert.match(String(noStart.content[0]?.text ?? ""), /已存在.*startLine/);
        const escape = await tool.execute(
            "edit2",
            { file: "../outside.ts", newText: "x", explanation: "why" },
            undefined,
            undefined,
            {},
        );
        assert.equal(escape.isError, true);
        assert.equal(entries.length, 0);
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("vs_propose_single 参数错误: 返回错误, 不创建提案, 不带 terminate", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-test2-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "a\nb\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const tool = tools.get("vs_propose_single");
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

test("vs_pause 包装 vs_propose_single：执行提案成功并带 terminate:true 暂停", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-test3-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "line1\nline2\nline3\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const pause = tools.get(PAUSE_TOOL_NAME);
        assert.ok(pause, "应注册 vs_pause");
        const ctx = {
            executeTool: async (name: string, args: unknown) => {
                const target = tools.get(name);
                if (!target) {
                    return {
                        toolCall: { type: "toolCall", id: "nested", name, arguments: args },
                        result: { content: [{ type: "text", text: `Tool ${name} not found` }], details: {} },
                        isError: true,
                    };
                }
                const result = await target.execute("nested-1", args, undefined, undefined, ctx);
                return {
                    toolCall: { type: "toolCall", id: "nested", name, arguments: args },
                    result,
                    isError: result.isError === true,
                };
            },
        };

        const res = await pause.execute(
            "outer-1",
            {
                tool: "vs_propose_single",
                args: { file: "a.ts", startLine: 2, endLine: 2, newText: "LINE2", explanation: "包一下再停" },
            },
            undefined,
            undefined,
            ctx,
        );
        assert.notEqual(res.isError, true);
        assert.equal(res.terminate, true, "包装调用成功后必须 terminate:true");
        assert.equal(entries.length, 1, "嵌套提案应生成条目");
        assert.ok(res.content.some((c) => (c.text ?? "").includes("提案")));
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("vs_pause 目标失败/参数错误：返回错误且不 terminate", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inpi-test4-"));
    fs.writeFileSync(path.join(tmp, "a.ts"), "a\nb\n", "utf8");
    const oldCwd = process.cwd();
    process.chdir(tmp);
    try {
        const { tools, entries } = setup();
        const pause = tools.get(PAUSE_TOOL_NAME);
        assert.ok(pause);
        const ctx = {
            executeTool: async (name: string, args: unknown) => {
                const target = tools.get(name);
                if (!target) {
                    return {
                        toolCall: { type: "toolCall", id: "nested", name, arguments: args },
                        result: { content: [{ type: "text", text: `Tool ${name} not found` }], details: {} },
                        isError: true,
                    };
                }
                const result = await target.execute("nested-1", args, undefined, undefined, ctx);
                return {
                    toolCall: { type: "toolCall", id: "nested", name, arguments: args },
                    result,
                    isError: result.isError === true,
                };
            },
        };

        const badProposal = await pause.execute(
            "o1",
            { tool: "vs_propose_single", args: { file: "a.ts", startLine: 99, newText: "x", explanation: "why" } },
            undefined,
            undefined,
            ctx,
        );
        assert.equal(badProposal.isError, true);
        assert.notEqual(badProposal.terminate, true, "目标失败不应暂停");
        assert.equal(entries.length, 0);

        const unknownTool = await pause.execute("o2", { tool: "no_such_tool", args: {} }, undefined, undefined, ctx);
        assert.equal(unknownTool.isError, true);
        assert.notEqual(unknownTool.terminate, true);

        const selfWrap = await pause.execute("o3", { tool: PAUSE_TOOL_NAME, args: {} }, undefined, undefined, ctx);
        assert.equal(selfWrap.isError, true);
        assert.notEqual(selfWrap.terminate, true);

        const noTool = await pause.execute("o4", { tool: "" }, undefined, undefined, ctx);
        assert.equal(noTool.isError, true);
        assert.notEqual(noTool.terminate, true);
    } finally {
        process.chdir(oldCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("提案决定 internal input：requestModel=true 空闲触发模型请求，忙时 followUp", () => {
    const { handlers, sent } = setup();
    const handler = handlers.get("input");
    assert.ok(handler, "应注册 input 拦截");
    const decision = {
        proposalId: "p-1",
        decision: "accepted",
        file: "a.ts",
        startLine: 2,
        endLine: 2,
        explanation: "改第二行",
        at: 1000,
    };
    const text = PROPOSAL_DECISION_INTERNAL_PREFIX + JSON.stringify({ decision, requestModel: true });

    const idleResult = handler({ type: "input", text, source: "rpc" }, { isIdle: () => true });
    assert.deepEqual(idleResult, { action: "handled" });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].message.customType, PROPOSAL_DECISION_CUSTOM_TYPE);
    assert.equal(sent[0].message.display, true);
    assert.match(String(sent[0].message.content), /已接受提案/);
    assert.deepEqual(sent[0].options, { triggerTurn: true });

    handler({ type: "input", text, source: "rpc" }, { isIdle: () => false });
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].options, { triggerTurn: true, deliverAs: "followUp" });
});

test("提案决定 internal input：requestModel=false 只进上下文不触发请求", () => {
    const { handlers, sent } = setup();
    const handler = handlers.get("input");
    assert.ok(handler);
    const decision = {
        proposalId: "p-2",
        decision: "rejected",
        file: "a.ts",
        startLine: 1,
        endLine: 1,
        explanation: "不改",
        at: 1000,
    };
    const text = PROPOSAL_DECISION_INTERNAL_PREFIX + JSON.stringify({ decision, requestModel: false });
    const res = handler({ type: "input", text, source: "rpc" }, { isIdle: () => true });
    assert.deepEqual(res, { action: "handled" });
    assert.equal(sent.length, 1);
    assert.match(String(sent[0].message.content), /已拒绝提案/);
    assert.deepEqual(sent[0].options, { triggerTurn: false });

    // 非内部消息不拦截
    assert.equal(handler({ type: "input", text: "普通用户消息", source: "rpc" }, { isIdle: () => true }), undefined);
    // 坏 payload 也要拦截，不能漏给模型
    assert.deepEqual(
        handler({ type: "input", text: PROPOSAL_DECISION_INTERNAL_PREFIX + "{bad", source: "rpc" }, { isIdle: () => true }),
        { action: "handled" },
    );
});
