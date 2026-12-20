/**
 * 技能领域单元测试
 *   ① scan: 读用户技能 + 扩展包技能(front-matter / 名称回退 / mine 标记)
 *   ② actions: refresh(隐藏过滤 / clickAction) / insertToChat / sendAsCommand /
 *              hide / remove(只读拒绝 / 二次确认) / create(建目录+模板) / openFile(reveal)
 *   ③ host: 7 个 kind 路由 + 动作后关面板 + 非法/未知消息
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSkillsActions } from "../../src/view/skills/actions.js";
import { createSkillsHost } from "../../src/view/skills/host.js";
import { readSkills } from "../../src/view/skills/scan.js";
import {
    clearMessages,
    getConfig,
    resetConfig,
    setConfig,
    setInputAnswer,
    setWarningAnswer,
} from "./vscode-stub.js";

// ═══════════════════════════════════════════════════════
//  夹具(临时 agent 目录, 不碰用户磁盘)
// ═══════════════════════════════════════════════════════

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-skills-test-"));
const oldEnv = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = tmpDir;

const userSkillsDir = path.join(tmpDir, "skills");
const writeSkill = (dir: string, content: string): void => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), content, "utf8");
};

const ALPHA = "---\nname: alpha\ndescription: 第一个技能\n---\n\n# alpha\n正文 ALPHA\n";
writeSkill(path.join(userSkillsDir, "alpha"), ALPHA);
writeSkill(path.join(userSkillsDir, "beta"), "---\ndescription: 没有 name 字段\n---\nbody beta\n");
writeSkill(path.join(userSkillsDir, "hidden-one"), "---\nname: hidden-one\n---\n");

// 扩展包技能(只读)
const extPkg = path.join(tmpDir, "npm", "node_modules", "@scope", "ext");
fs.mkdirSync(extPkg, { recursive: true });
fs.writeFileSync(
    path.join(extPkg, "package.json"),
    JSON.stringify({ name: "@scope/ext", pi: { skills: ["./skills"] } }),
    "utf8",
);
writeSkill(path.join(extPkg, "skills", "ext-skill"), "---\nname: ext-skill\ndescription: 扩展技能\n---\n");

// ═══════════════════════════════════════════════════════
//  ① scan
// ═══════════════════════════════════════════════════════

test("readSkills: 用户技能 + 扩展技能, mine/source/description 正确", () => {
    const { dir, skills } = readSkills();
    assert.equal(dir, userSkillsDir);
    const byName = new Map(skills.map((s) => [s.name, s]));

    assert.deepEqual(skills.map((s) => s.name), ["alpha", "beta", "ext-skill", "hidden-one"]);

    const a = byName.get("alpha")!;
    assert.equal(a.description, "第一个技能");
    assert.equal(a.mine, true);
    assert.equal(a.source, "用户技能");
    assert.equal(a.path, path.join(userSkillsDir, "alpha", "SKILL.md"));

    // 没有 name 字段 → 用目录名; 没有 description → null
    const b = byName.get("beta")!;
    assert.equal(b.description, "没有 name 字段");
    assert.equal(b.mine, true);

    const e = byName.get("ext-skill")!;
    assert.equal(e.mine, false, "扩展包提供的技能是只读");
    assert.equal(e.source, "@scope/ext");
});

// ═══════════════════════════════════════════════════════
//  ② actions
// ═══════════════════════════════════════════════════════

function mkActions() {
    const posted: Array<{ kind: string; payload: unknown }> = [];
    const chatPosted: Array<{ kind: string; payload: unknown }> = [];
    const actions = createSkillsActions({
        post: (kind, payload) => posted.push({ kind, payload }),
        postChat: (kind, payload) => chatPosted.push({ kind, payload }),
    });
    return { actions, posted, chatPosted };
}

test("refresh: 扫盘 + 隐藏过滤 + clickAction 归一化", async () => {
    resetConfig();
    setConfig("pi-bridge", "skills.clickAction", "send");
    setConfig("pi-bridge", "skills.hidden", ["hidden-one"]);
    const { actions, posted } = mkActions();
    await actions.refresh();

    const msg = posted.at(-1)!;
    assert.equal(msg.kind, "skills");
    const p = msg.payload as { dir: string; clickAction: string; skills: { name: string }[] };
    assert.equal(p.dir, userSkillsDir);
    assert.equal(p.clickAction, "send");
    assert.deepEqual(p.skills.map((s) => s.name), ["alpha", "beta", "ext-skill"]);

    // 非法 clickAction 值 → 归一到 insert
    setConfig("pi-bridge", "skills.clickAction", "bogus");
    await actions.refresh();
    assert.equal((posted.at(-1)!.payload as { clickAction: string }).clickAction, "insert");
});

test("insertToChat / sendAsCommand: 推给聊天页", () => {
    resetConfig();
    const { actions, chatPosted } = mkActions();

    actions.insertToChat("alpha");
    assert.deepEqual(chatPosted.at(-1), {
        kind: "insertToInput",
        payload: { text: ALPHA },
    });

    actions.sendAsCommand("alpha");
    assert.deepEqual(chatPosted.at(-1), {
        kind: "sendText",
        payload: { text: "/skill:alpha" },
    });

    // 不存在的技能 → 不推消息
    const before = chatPosted.length;
    actions.insertToChat("nope");
    assert.equal(chatPosted.length, before);
});

test("hide: 写回 VS Code 配置 + 重推列表(该项消失)", async () => {
    resetConfig();
    setConfig("pi-bridge", "skills.hidden", []);
    const { actions, posted } = mkActions();
    await actions.hide("beta");

    assert.deepEqual(getConfig("pi-bridge", "skills.hidden"), ["beta"]);
    assert.ok(posted.some((x) => x.kind === "skillToast" && (x.payload as { text: string }).text.includes("已隐藏")));
    const listed = posted.filter((x) => x.kind === "skills").at(-1)!.payload as { skills: { name: string }[] };
    assert.equal(listed.skills.some((s) => s.name === "beta"), false);
});

test("remove: 只读技能拒绝; 取消不动; 确认后删目录", async () => {
    resetConfig();
    const { actions, posted } = mkActions();
    clearMessages();

    // 只读技能 → 直接拒绝
    await actions.remove("ext-skill");
    const last = posted.at(-1)!;
    assert.equal(last.kind, "skillToast");
    assert.equal((last.payload as { err: boolean }).err, true);
    assert.equal(fs.existsSync(path.join(userSkillsDir, "ext-skill")), false);
    assert.ok(fs.existsSync(path.join(extPkg, "skills", "ext-skill")));

    // 取消二次确认 → 目录还在
    setWarningAnswer(undefined);
    await actions.remove("alpha");
    assert.ok(fs.existsSync(path.join(userSkillsDir, "alpha", "SKILL.md")));

    // 点「删除」→ 目录没了
    setWarningAnswer("删除");
    await actions.remove("alpha");
    assert.equal(fs.existsSync(path.join(userSkillsDir, "alpha")), false);
    const toast = posted.filter((x) => x.kind === "skillToast").at(-1)!.payload as {
        text: string;
        err: boolean;
    };
    assert.equal(toast.err, false);
    assert.ok(toast.text.includes("已删除:alpha"));
});

test("create: 输入名字 → 建目录 + SKILL.md 模板 + toast + 刷新", async () => {
    resetConfig();
    const { actions, posted } = mkActions();
    setInputAnswer("new-skill");
    await actions.create();
    setInputAnswer(undefined);

    const file = path.join(userSkillsDir, "new-skill", "SKILL.md");
    assert.ok(fs.existsSync(file));
    const text = fs.readFileSync(file, "utf8");
    assert.ok(text.startsWith("---\nname: new-skill\ndescription:"));
    assert.ok(text.includes("# new-skill"));
    assert.ok(
        posted.some((x) => x.kind === "skillToast" && (x.payload as { text: string }).text.includes("已创建:new-skill")),
    );
    const listed = posted.filter((x) => x.kind === "skills").at(-1)!.payload as { skills: { name: string }[] };
    assert.ok(listed.skills.some((s) => s.name === "new-skill"));

    // 取消输入 → 什么都不建
    setInputAnswer(undefined);
    const before = fs.readdirSync(userSkillsDir).length;
    await actions.create();
    assert.equal(fs.readdirSync(userSkillsDir).length, before);
});

test("openFile: 找不到不抛错; reveal / 只读预览都不炸", async () => {
    clearMessages();
    const { actions } = mkActions();
    await actions.openFile("nope", false);
    await actions.openFile("ext-skill", true); // reveal 走 commands.executeCommand
    await actions.openFile("ext-skill", false); // 只读 → 未命名文档预览
    await actions.openFile("beta", false); // 自己的 → 直接打开
});

// ═══════════════════════════════════════════════════════
//  ③ host
// ═══════════════════════════════════════════════════════

test("skills-host: 7 个 kind 路由 + 动作后关面板", async () => {
    const calls: string[] = [];
    let closeCount = 0;
    const handle = createSkillsHost({
        actions: {
            refresh: async () => {
                calls.push("refresh");
            },
            openFile: async (n, reveal) => {
                calls.push(`openFile:${n}:${reveal}`);
            },
            remove: async (n) => {
                calls.push(`remove:${n}`);
            },
            hide: async (n) => {
                calls.push(`hide:${n}`);
            },
            create: async () => {
                calls.push("create");
            },
            insertToChat: (n) => {
                calls.push(`insert:${n}`);
            },
            sendAsCommand: (n) => {
                calls.push(`send:${n}`);
            },
        },
        closePanelAfterAction: () => {
            closeCount += 1;
        },
    });

    handle("openSkills");
    handle("skillOpenFile", { name: "alpha" });
    handle("skillOpenFile", { name: "alpha", reveal: true });
    handle("skillDelete", { name: "alpha" });
    handle("skillHide", { name: "alpha" });
    handle("skillCreate");
    handle("skillInsert", { name: "alpha" });
    handle("skillAsCommand", { name: "alpha" });
    // 缺 name → 忽略; 未知 kind → 忽略
    handle("skillDelete", {});
    handle("skillInsert", {});
    handle("nope");
    await new Promise((r) => setTimeout(r, 0));

    assert.deepEqual(calls, [
        "refresh",
        "openFile:alpha:false",
        "openFile:alpha:true",
        "remove:alpha",
        "hide:alpha",
        "create",
        "insert:alpha",
        "send:alpha",
    ]);
    assert.equal(closeCount, 2, "只有 insert / send 会关面板");
});

test.after(() => {
    resetConfig();
    if (oldEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
