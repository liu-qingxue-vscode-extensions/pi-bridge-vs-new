import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import registerInPi from "../../src/in-pi/index.js";
import { createDraftRepo } from "../../src/bridge/draft/repo.js";
import {
    PROPOSAL_END_TOOL_NAME,
    PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE,
    PROPOSAL_WRAP_TOOL_NAME,
} from "../../src/bridge/proposal-take.js";
import { draftRepoDir } from "../../src/bridge/workspace-data.js";

const tempDirs: string[] = [];

function tempWorkspace(): string {
    const dir = mkdtempSync(join(tmpdir(), "pi-proposal-tools-test-"));
    tempDirs.push(dir);
    return dir;
}

function setupRepo(): string {
    const dir = tempWorkspace();
    const git = (args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
    git(["init"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.com"]);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "a.ts"), "line1\n", "utf8");
    git(["add", "."]);
    git(["commit", "-m", "init"]);
    return dir;
}

function setupPi() {
    interface FakeTool {
        name: string;
        promptGuidelines?: string[];
        execute: (
            toolCallId: string,
            params: unknown,
            signal: unknown,
            onUpdate: unknown,
            ctx: unknown,
        ) => Promise<{ content: { type: string; text?: string }[]; details: unknown; isError?: boolean }>;
    }
    const tools = new Map<string, FakeTool>();
    const handlers = new Map<string, ((event: unknown, ctx: unknown) => unknown)[]>();
    const entries: { customType: string; data: unknown }[] = [];
    const pi = {
        on(event: string, handler: (event: unknown, ctx: unknown) => unknown) {
            const list = handlers.get(event) ?? [];
            list.push(handler);
            handlers.set(event, list);
            return () => {};
        },
        registerTool(tool: FakeTool) {
            tools.set(tool.name, tool);
        },
        registerCommand() {},
        appendEntry(customType: string, data: unknown) {
            entries.push({ customType, data });
        },
        sendMessage() {},
    };
    registerInPi(pi as never);
    return { tools, handlers, entries };
}

async function fire(
    handlers: Map<string, ((event: unknown, ctx: unknown) => unknown)[]>,
    event: string,
    payload: unknown,
    ctx: unknown,
): Promise<void> {
    for (const h of handlers.get(event) ?? []) {
        await h(payload, ctx);
    }
}

function shadowGit(ws: string, args: string[]): string {
    return execFileSync("git", ["--git-dir", draftRepoDir(ws), "--work-tree", ws, ...args], {
        cwd: ws,
        encoding: "utf8",
    }).trimEnd();
}

test.after(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

test("提案三工具：start 进入模式并拦截直接工具调用，end 单纯结束", async () => {
    const ws = setupRepo();
    await createDraftRepo(ws);
    const { tools, handlers, entries } = setupPi();

    const start = tools.get("vs_proposal_start");
    const wrap = tools.get(PROPOSAL_WRAP_TOOL_NAME);
    const end = tools.get(PROPOSAL_END_TOOL_NAME);
    assert.ok(start && wrap && end);
    const wrapRules = (wrap.promptGuidelines ?? []).join("\n");
    assert.match(wrapRules, /不能是 JSON 字符串/);
    assert.match(wrapRules, /edits: \[\{ oldText, newText \}\]/);

    const ctx = { cwd: ws, hasUI: false };
    // 不在模式时直接调用普通工具不会被拦
    let guard = handlers.get("tool_call") ?? [];
    assert.equal(guard[0]({ toolName: "edit", toolCallId: "c0", input: {} }, ctx), undefined);

    const started = await start.execute("s1", {}, undefined, undefined, ctx);
    assert.notEqual(started.isError, true);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].customType, PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE);
    assert.equal((entries[0].data as { phase?: string }).phase, "start");

    // 模式中：普通工具直接调用被拦；包装器 / 嵌套调用 / end 放行
    guard = handlers.get("tool_call") ?? [];
    const blocked = guard[0]({ toolName: "edit", toolCallId: "c1", input: {} }, ctx) as { block?: boolean; reason?: string };
    assert.equal(blocked.block, true);
    assert.match(blocked.reason ?? "", /vs_proposal_wrap/);
    assert.equal(guard[0]({ toolName: PROPOSAL_WRAP_TOOL_NAME, toolCallId: "w1", input: {} }, ctx), undefined);
    assert.equal(
        guard[0]({ toolName: "edit", toolCallId: "w1/1", parentToolCallId: "w1", input: {} }, ctx),
        undefined,
    );
    assert.equal(guard[0]({ toolName: PROPOSAL_END_TOOL_NAME, toolCallId: "e1", input: {} }, ctx), undefined);
    assert.equal((guard[0]({ toolName: "vs_pause", toolCallId: "p1", input: {} }, ctx) as { block?: boolean }).block, true);

    const ended = await end.execute("e1", { pause: true }, undefined, undefined, ctx);
    assert.notEqual(ended.isError, true);
    assert.equal((ended as { terminate?: boolean }).terminate, true);
    assert.equal(entries.length, 2);
    const endEntry = entries[1].data as { phase?: string; startCommit?: string; endCommit?: string };
    assert.equal(endEntry.phase, "end");
    assert.ok(endEntry.startCommit);
    assert.ok(endEntry.endCommit);
    // 结束后恢复正常
    guard = handlers.get("tool_call") ?? [];
    assert.equal(guard[0]({ toolName: "edit", toolCallId: "c2", input: {} }, ctx), undefined);
});

test("提案包装器：执行内层工具、透传结果并把 proposalDescription 挂到草稿提交", async () => {
    const ws = setupRepo();
    await createDraftRepo(ws);
    const { tools, handlers, entries } = setupPi();
    const start = tools.get("vs_proposal_start");
    const wrap = tools.get(PROPOSAL_WRAP_TOOL_NAME);
    const end = tools.get(PROPOSAL_END_TOOL_NAME);
    assert.ok(start && wrap && end);
    const ctx = { cwd: ws, hasUI: false };
    await start.execute("s1", {}, undefined, undefined, ctx);

    let calledTarget = "";
    let calledArgs: unknown;
    const wrapCtx = {
        cwd: ws,
        executeTool: async (target: string, args: unknown) => {
            calledTarget = target;
            calledArgs = args;
            writeFileSync(join(ws, "src", "a.ts"), "line1\nline2\n", "utf8");
            // 模拟嵌套工具产生 tool_result（带 parentToolCallId = 包装器调用 id）
            await fire(
                handlers,
                "tool_result",
                {
                    toolName: target,
                    toolCallId: "wrap-1/1",
                    parentToolCallId: "wrap-1",
                    isError: false,
                    input: args,
                    content: [],
                },
                baseCtx(ws),
            );
            // 等 capture 链落盘
            await new Promise((r) => setTimeout(r, 30));
            return {
                result: { content: [{ type: "text", text: "inner done" }], details: { inner: true } },
                isError: false,
            };
        },
    };
    const res = await wrap.execute(
        "wrap-1",
        {
            tool: "edit",
            args: { file: "src/a.ts", oldText: "line1", newText: "line1\nline2" },
            proposalDescription: "  这一步的意图  ",
        },
        undefined,
        undefined,
        wrapCtx,
    );
    assert.equal(calledTarget, "edit");
    assert.deepEqual(calledArgs, { file: "src/a.ts", oldText: "line1", newText: "line1\nline2" });
    assert.notEqual(res.isError, true);
    assert.equal(res.content[0].text, "inner done");
    const details = res.details as { wrappedTool?: string; proposalDescription?: string; innerDetails?: unknown };
    assert.equal(details.wrappedTool, "edit");
    assert.equal(details.proposalDescription, "这一步的意图");
    assert.deepEqual(details.innerDetails, { inner: true });

    const msg = shadowGit(ws, ["log", "-1", "--format=%B"]);
    assert.match(msg, /Pi-Proposal-Description: "这一步的意图"/);
    // 不在提案模式时也可包装，但不会改变模式
    const ended = await end.execute("e1", {}, undefined, undefined, ctx);
    assert.notEqual(ended.isError, true);
    assert.notEqual((ended as { terminate?: boolean }).terminate, true);
    assert.equal(entries.length, 2);

    // 禁止包装自身 / vs_pause / 模式开始 / 模式结束，避免嵌套
    const selfWrap = await wrap.execute("w2", { tool: PROPOSAL_WRAP_TOOL_NAME }, undefined, undefined, ctx);
    assert.equal(selfWrap.isError, true);
    const pauseWrap = await wrap.execute("w3", { tool: "vs_pause" }, undefined, undefined, ctx);
    assert.equal(pauseWrap.isError, true);
    const endWrap = await wrap.execute("w4", { tool: PROPOSAL_END_TOOL_NAME }, undefined, undefined, ctx);
    assert.equal(endWrap.isError, true);
    const startWrap = await wrap.execute("w5", { tool: "vs_proposal_start" }, undefined, undefined, ctx);
    assert.equal(startWrap.isError, true);
});

test("提案工具：start 自动初始化录制记录；非 Git 仓库报错；未开始/重复 start 报错", async () => {
    const ws = setupRepo();
    const { tools } = setupPi();
    const start = tools.get("vs_proposal_start");
    const end = tools.get(PROPOSAL_END_TOOL_NAME);
    assert.ok(start && end);
    const ctx = { cwd: ws, hasUI: false };
    const noActive = await end.execute("e1", {}, undefined, undefined, ctx);
    assert.equal(noActive.isError, true);

    // Git 仓库但尚无草稿仓库 → start 自动创建并成功
    assert.equal(existsSync(draftRepoDir(ws)), false);
    const ok = await start.execute("s2", {}, undefined, undefined, ctx);
    assert.notEqual(ok.isError, true);
    assert.ok(existsSync(draftRepoDir(ws)));
    const dup = await start.execute("s3", {}, undefined, undefined, ctx);
    assert.equal(dup.isError, true);
    assert.match(dup.content[0].text ?? "", /已经在提案监控模式/);
    await end.execute("e2", {}, undefined, undefined, ctx);

    // 非 Git 仓库路径：直接报错，不产生录制目录
    const nonGit = tempWorkspace();
    writeFileSync(join(nonGit, "a.txt"), "a\n", "utf8");
    const bad = await start.execute("s4", {}, undefined, undefined, { cwd: nonGit, hasUI: false });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text ?? "", /不是 Git 仓库/);
    assert.equal(existsSync(join(nonGit, ".pi")), false);
});

function baseCtx(ws: string) {
    return { cwd: ws, hasUI: false };
}
