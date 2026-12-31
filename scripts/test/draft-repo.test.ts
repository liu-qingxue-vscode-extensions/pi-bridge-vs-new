import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
    captureDraftSnapshot,
    createDraftRepo,
    draftMetaPath,
    draftRepoExists,
    readDraftMeta,
} from "../../src/bridge/draft/repo.js";
import { draftRepoDir, workspaceDataDir } from "../../src/bridge/workspace-data.js";
import registerInPi from "../../src/in-pi/index.js";

const tempDirs: string[] = [];

function tempWorkspace(): string {
    const dir = mkdtempSync(join(tmpdir(), "pi-draft-test-"));
    tempDirs.push(dir);
    return dir;
}

function git(cwd: string, args: string[]): string {
    return execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
}

function shadowGit(workspace: string, args: string[]): string {
    return git(workspace, ["--git-dir", draftRepoDir(workspace), "--work-tree", workspace, ...args]);
}

function setupMainRepo(workspace: string): string {
    git(workspace, ["init"]);
    git(workspace, ["config", "user.name", "Test"]);
    git(workspace, ["config", "user.email", "test@example.com"]);
    writeFileSync(join(workspace, ".gitignore"), "dist/\n", "utf8");
    mkdirSync(join(workspace, "src"), { recursive: true });
    writeFileSync(join(workspace, "src", "a.ts"), "line1\n", "utf8");
    writeFileSync(join(workspace, "src", "b.ts"), "b1\n", "utf8");
    git(workspace, ["add", "."]);
    git(workspace, ["commit", "-m", "init"]);
    return git(workspace, ["rev-parse", "HEAD"]);
}

test.after(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

test("draft repo: 创建独立仓库，记录主仓 HEAD，尊重 .gitignore 并排除自身", async () => {
    const ws = tempWorkspace();
    const mainHead = setupMainRepo(ws);
    mkdirSync(join(ws, "dist"), { recursive: true });
    writeFileSync(join(ws, "dist", "out.js"), "ignored\n", "utf8");
    writeFileSync(join(ws, "src", "new.ts"), "new\n", "utf8"); // 未提交的当前工作区文件

    const r = await createDraftRepo(ws);
    assert.equal(r.created, true);
    assert.equal(r.meta.mainHead, mainHead);
    assert.equal(r.meta.workspaceRoot, ws);
    assert.ok(existsSync(draftMetaPath(ws)));
    assert.equal(readDraftMeta(ws)?.mainHead, mainHead);
    assert.ok(existsSync(join(draftRepoDir(ws), "HEAD")));

    // 主仓库本机 ignore 被写入，未改受版本控制的 .gitignore
    const exclude = readFileSync(join(ws, ".git", "info", "exclude"), "utf8");
    assert.match(exclude, /\.pi\/pi-bridge-vs\//);
    assert.equal(readFileSync(join(ws, ".gitignore"), "utf8"), "dist/\n");

    // 初始提交包含工作区文件，不含 ignored 产物，也不含自身数据目录
    const files = shadowGit(ws, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n");
    assert.ok(files.includes("src/a.ts"));
    assert.ok(files.includes("src/new.ts"));
    assert.ok(!files.includes("dist/out.js"));
    assert.ok(!files.some((f) => f.startsWith(".pi/pi-bridge-vs")));

    // 无变化不重复创建
    const again = await createDraftRepo(ws);
    assert.equal(again.created, false);
});

test("draft repo: 非 Git 仓库路径直接不生效", async () => {
    const ws = tempWorkspace();
    writeFileSync(join(ws, "a.txt"), "a\n", "utf8");
    await assert.rejects(() => createDraftRepo(ws), /不是 Git 仓库/);
    assert.equal(draftRepoExists(ws), false);
    assert.equal(existsSync(workspaceDataDir(ws)), false);
});

test("draft repo: 空 Git 仓库可创建，mainHead 为 null", async () => {
    const ws = tempWorkspace();
    git(ws, ["init"]);
    writeFileSync(join(ws, "a.txt"), "a\n", "utf8");
    const r = await createDraftRepo(ws);
    assert.equal(r.created, true);
    assert.equal(r.meta.mainHead, null);
    assert.ok(existsSync(draftRepoDir(ws)));
});

test("draft repo: 每次 capture 仅在有变化时提交，忽略产物变化不提交", async () => {
    const ws = tempWorkspace();
    setupMainRepo(ws);
    mkdirSync(join(ws, "dist"), { recursive: true });
    writeFileSync(join(ws, "dist", "out.js"), "v1\n", "utf8");
    await createDraftRepo(ws);
    const init = shadowGit(ws, ["rev-parse", "HEAD"]);

    // 无变化
    const no = await captureDraftSnapshot(ws, { toolName: "read", toolCallId: "c1" });
    assert.equal(no.ok, true);
    assert.equal(no.changed, false);
    assert.equal(shadowGit(ws, ["rev-parse", "HEAD"]), init);

    // 只改 ignored 文件 → 不提交
    writeFileSync(join(ws, "dist", "out.js"), "v2\n", "utf8");
    const ignored = await captureDraftSnapshot(ws, { toolName: "bash", toolCallId: "c2" });
    assert.equal(ignored.changed, false);
    assert.equal(shadowGit(ws, ["rev-parse", "HEAD"]), init);

    // 改工作区文件 → 提交，带工具元数据
    writeFileSync(join(ws, "src", "a.ts"), "line1\nline2\n", "utf8");
    const c = await captureDraftSnapshot(ws, { toolName: "edit", toolCallId: "call-9" });
    assert.equal(c.ok, true);
    assert.equal(c.changed, true);
    assert.ok(c.commit);
    assert.notEqual(c.commit, init);
    assert.equal(shadowGit(ws, ["rev-parse", "HEAD"]), c.commit);
    const msg = shadowGit(ws, ["log", "-1", "--format=%B"]);
    assert.match(msg, /draft: edit/);
    assert.match(msg, /Pi-Tool: edit/);
    assert.match(msg, /Pi-Tool-Call: call-9/);

    // 删除文件也算变化
    rmSync(join(ws, "src", "b.ts"));
    const del = await captureDraftSnapshot(ws, { toolName: "bash", toolCallId: "c3", isError: true });
    assert.equal(del.changed, true);
    assert.match(shadowGit(ws, ["log", "-1", "--format=%B"]), /Pi-Tool-Error: true/);
    assert.ok(!shadowGit(ws, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").includes("src/b.ts"));

    // 草稿数据目录自身变化不触发提交
    writeFileSync(join(workspaceDataDir(ws), "meta.json"), JSON.stringify(readDraftMeta(ws)), "utf8");
    const self = await captureDraftSnapshot(ws, { toolName: "write", toolCallId: "c4" });
    assert.equal(self.changed, false);
});

test("draft repo: 未创建时 capture 返回 absent 不报错", async () => {
    const ws = tempWorkspace();
    assert.equal(draftRepoExists(ws), false);
    const r = await captureDraftSnapshot(ws, { toolName: "edit" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "absent");
});

test("in-pi tool_result hook: 每次工具调用结束捕获草稿提交", async () => {
    const ws = tempWorkspace();
    setupMainRepo(ws);
    await createDraftRepo(ws);
    const before = shadowGit(ws, ["rev-parse", "HEAD"]);

    interface FakeTool {
        name: string;
        execute: (...args: unknown[]) => Promise<unknown>;
    }
    const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
    const tools = new Map<string, FakeTool>();
    const pi = {
        on(event: string, handler: (event: unknown, ctx: unknown) => unknown) {
            handlers.set(event, handler);
            return () => {};
        },
        registerTool(tool: FakeTool) {
            tools.set(tool.name, tool);
        },
        appendEntry() {},
        sendMessage() {},
        registerCommand() {},
    };
    registerInPi(pi as never);
    const hook = handlers.get("tool_result");
    assert.ok(hook, "应注册 tool_result hook");

    writeFileSync(join(ws, "src", "a.ts"), "line1\nchanged\n", "utf8");
    await hook(
        { toolName: "edit", toolCallId: "call-x", isError: false, input: {}, content: [] },
        { cwd: ws, hasUI: false },
    );
    const after = shadowGit(ws, ["rev-parse", "HEAD"]);
    assert.notEqual(after, before);
    assert.match(shadowGit(ws, ["log", "-1", "--format=%B"]), /Pi-Tool-Call: call-x/);
});

test("in-pi create-draft-repo 命令：确认后创建，已存在不重复，拒绝不创建", async () => {
    interface FakeCommand {
        description?: string;
        handler: (args: string, ctx: unknown) => Promise<void>;
    }
    function setupCommand() {
        const commands = new Map<string, FakeCommand>();
        const pi = {
            on() {
                return () => {};
            },
            registerTool() {},
            registerCommand(name: string, cmd: FakeCommand) {
                commands.set(name, cmd);
            },
            appendEntry() {},
            sendMessage() {},
        };
        registerInPi(pi as never);
        return commands;
    }

    const ws = tempWorkspace();
    setupMainRepo(ws);
    const commands = setupCommand();
    const cmd = commands.get("create-draft-repo");
    assert.ok(cmd, "应注册 pi 命令 create-draft-repo");

    const notices: string[] = [];
    let askCount = 0;
    const ctx = {
        cwd: ws,
        hasUI: true,
        ui: {
            confirm: async () => {
                askCount++;
                return true;
            },
            notify: (msg: string) => notices.push(msg),
        },
    };
    await cmd.handler("", ctx);
    assert.equal(askCount, 1);
    assert.ok(draftRepoExists(ws));
    assert.match(notices.join("\n"), /草稿仓库已创建/);

    // 已存在时不重复创建、也不再询问
    const before = shadowGit(ws, ["rev-parse", "HEAD"]);
    await cmd.handler("", ctx);
    assert.equal(askCount, 1);
    assert.equal(shadowGit(ws, ["rev-parse", "HEAD"]), before);
    assert.match(notices.join("\n"), /已存在/);

    // 拒绝确认不创建
    const ws2 = tempWorkspace();
    setupMainRepo(ws2);
    await cmd.handler("", {
        cwd: ws2,
        hasUI: true,
        ui: { confirm: async () => false, notify() {} },
    });
    assert.equal(draftRepoExists(ws2), false);

    // 非 Git 仓库路径：不询问、不创建
    const ws3 = tempWorkspace();
    writeFileSync(join(ws3, "a.txt"), "a\n", "utf8");
    const msgs3: string[] = [];
    await cmd.handler("", {
        cwd: ws3,
        hasUI: true,
        ui: {
            confirm: async () => {
                throw new Error("非仓库路径不应弹确认");
            },
            notify: (msg: string) => msgs3.push(msg),
        },
    });
    assert.equal(draftRepoExists(ws3), false);
    assert.match(msgs3.join("\n"), /不是 Git 仓库/);
});
