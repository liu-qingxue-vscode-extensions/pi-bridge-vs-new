/**
 * 自由按钮容器单元测试
 *   ① store: normalizeItem / buildCommandLine / find/remove/collectIcons / moveCommand
 *   ② controller: push(railCommands + 图标兜底) / newDraft / edit / run(无参·独立窗口·串行)
 *                 / remove / move / save(父亲约束·图标物化·旧图标清理)
 *   ③ host: 配置页消息路由(保存/取消/非法)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CommandController } from "../../src/view/command/controller.js";
import { createCommandHost } from "../../src/view/command/host.js";
import {
    buildCommandLine,
    collectIcons,
    findCommand,
    findParentCommand,
    moveCommand,
    normalizeItem,
    removeCommand,
    type CmdItem,
} from "../../src/view/command/store.js";
import {
    getConfig,
    lastWebviewPanel,
    resetConfig,
    resetWebviewPanels,
    setConfig,
    setInputAnswer,
    setQuickPickAnswer,
} from "./vscode-stub.js";

// ═══════════════════════════════════════════════════════
//  ① store(纯函数)
// ═══════════════════════════════════════════════════════

test("normalizeItem: 外部形状 → 合法条目(补 id / 默认 type / 丢弃未知字段 / 递归)", () => {
    const item = normalizeItem({
        label: "点我",
        type: "unknown",
        bogus: 123,
        fields: [{ label: "参数" }, { label: "选项", kind: "select", options: ["a", 1, "b"] }],
        children: [{ label: "子", id: "kid" }],
    });
    assert.equal(item.label, "点我");
    assert.equal(item.type, "button");
    assert.ok(item.id.length > 0);
    assert.equal((item as unknown as Record<string, unknown>).bogus, undefined);
    assert.equal(item.fields?.length, 2);
    assert.equal(item.fields?.[0].kind, "fixed");
    assert.equal(item.fields?.[0].label, "", "固定值不保留标签");
    assert.deepEqual(item.fields?.[1].options, ["a", "b"]);
    assert.equal(item.children?.[0].id, "kid");

    const empty = normalizeItem(null);
    assert.equal(empty.label, "");
    assert.equal(empty.type, "button");
    assert.ok(empty.id.length > 0);
});

test("buildCommandLine: fixed/select/any 默认值与空值跳过", () => {
    const item: CmdItem = {
        id: "x",
        label: "x",
        type: "button",
        command: "dir",
        fields: [
            { id: "f1", label: "固定", kind: "fixed", value: "add" },
            { id: "f2", label: "选", kind: "select", options: ["write", "read"] },
            { id: "f3", label: "任意", kind: "any" },
        ],
    };
    assert.equal(buildCommandLine(item), "/dir add write");
    assert.equal(buildCommandLine(item, { f2: "read", f3: "42" }), "/dir add read 42");
    assert.equal(buildCommandLine(item, { f3: "" }), "/dir add write");
});

test("findCommand / findParentCommand / removeCommand / collectIcons 递归", () => {
    const items: CmdItem[] = [
        { id: "g", label: "组", type: "group", children: [{ id: "c", label: "子", type: "button", icon: "icons/c.png" }] },
        { id: "b", label: "按钮", type: "button", icon: "icons/b.png" },
    ];
    assert.equal(findCommand(items, "c")?.label, "子");
    assert.equal(findParentCommand(items, "c")?.id, "g");
    assert.equal(findParentCommand(items, "b"), undefined, "顶层条目没有父收纳器");
    const withoutG = removeCommand(items, "g");
    assert.equal(withoutG.length, 1);
    assert.deepEqual(collectIcons(findCommand(items, "g")!), ["icons/c.png"]);
});

test("moveCommand: 同容器重排成功, 跨容器拒绝", () => {
    const items: CmdItem[] = [
        { id: "a", label: "a", type: "button" },
        { id: "b", label: "b", type: "button" },
        { id: "g", label: "g", type: "group", children: [{ id: "c", label: "c", type: "button" }] },
    ];
    assert.equal(moveCommand(items, "b", "a", true), true);
    assert.deepEqual(items.map((x) => x.id), ["b", "a", "g"]);
    assert.equal(moveCommand(items, "c", "a", true), false, "不同容器不应重排");
    assert.deepEqual(items.map((x) => x.id), ["b", "a", "g"]);
});

// ═══════════════════════════════════════════════════════
//  ② controller
// ═══════════════════════════════════════════════════════

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-command-test-"));
const storageDir = path.join(tmpDir, "storage");
fs.mkdirSync(path.join(storageDir, "icons"), { recursive: true });
fs.writeFileSync(path.join(storageDir, "icons", "pic.png"), Buffer.from("fakepng"));

const initialButtons = (): unknown => [
    { id: "b1", label: "发命令", type: "button", command: "test" },
    {
        id: "g1",
        label: "收纳器",
        type: "group",
        command: "dir",
        lockCommand: true,
        children: [{ id: "c1", label: "子按钮", type: "button", command: "other" }],
    },
    {
        id: "b-panel",
        label: "独立窗口",
        type: "button",
        command: "args",
        inputMode: "panel",
        fields: [
            { id: "f1", label: "操作", kind: "select", options: ["add", "write"] },
            { id: "f2", label: "数量", kind: "any", subType: "number" },
        ],
    },
    {
        id: "b-serial",
        label: "串行",
        type: "button",
        command: "s",
        inputMode: "serial",
        fields: [
            { id: "s1", label: "固定", kind: "fixed", value: "fixedval" },
            { id: "s2", label: "选一个", kind: "select", options: ["x", "y"] },
            { id: "s3", label: "输入", kind: "any" },
        ],
    },
    { id: "b-icon", label: "带图标", type: "button", command: "ic", icon: "icons/pic.png" },
];

const chatPosted: Array<{ kind: string; payload: unknown }> = [];
const pushedReqs: Array<Array<{ id: string; method: string; [k: string]: unknown }>> = [];
let localHandler: ((id: string, res: { value?: string; confirmed?: boolean; cancelled?: boolean }) => boolean) | null =
    null;
const queueLog: string[] = [];

const fakeInteraction = {
    hasPending: () => false,
    pushMany(reqs: Array<{ id: string; method: string; [k: string]: unknown }>) {
        pushedReqs.push(reqs);
        queueLog.push(`pushMany:${reqs.length}`);
    },
    dropTask(taskId: string) {
        queueLog.push(`dropTask:${taskId}`);
    },
    resolved(id: string) {
        queueLog.push(`resolved:${id}`);
    },
    setLocalReplyHandler(h: typeof localHandler) {
        localHandler = h;
    },
};

const controller = new CommandController({
    // 页面 html 从 <repo>/dist/webview 读, 所以扩展根指向仓库根
    extensionUri: { fsPath: process.cwd() } as never,
    storageDir,
    postChat: (kind, payload) => chatPosted.push({ kind, payload }),
    interaction: fakeInteraction as never,
    toWebviewUri: (absPath) => `webview:${absPath}`,
});

const lastChat = () => chatPosted.at(-1);
const buttonsOnDisk = () => getConfig("pi-bridge", "commands.buttons") as CmdItem[];
const tick = () => new Promise((r) => setTimeout(r, 10));

test.beforeEach(() => {
    resetConfig();
    setConfig("pi-bridge", "commands.buttons", initialButtons());
    chatPosted.length = 0;
    pushedReqs.length = 0;
    queueLog.length = 0;
    resetWebviewPanels();
});

test("push: railCommands 推送 + 托管图标转 URI + data URI 兜底", () => {
    controller.push();
    const msg = lastChat();
    assert.equal(msg?.kind, "railCommands");
    const items = msg?.payload as CmdItem[];
    assert.equal(items.length, 5);
    assert.equal(items[0].label, "发命令");
    const withIcon = items.find((x) => x.id === "b-icon")!;
    assert.equal(withIcon.icon, `webview:${path.join(storageDir, "icons", "pic.png")}`);
    assert.ok(withIcon.iconData?.startsWith("data:image/png;base64,"));
    // emoji 图标(非 icons/ 托管)原样
    const png = items.find((x) => x.id === "b-panel")!;
    assert.equal(png.icon, undefined);
});

test("newDraft / edit: 发 commandDraft 到配置页(含 parent 锁与 isNew)", () => {
    controller.newDraft("g1");
    let panel = lastWebviewPanel()!;
    let draftMsg = panel.posted.at(-1) as { kind: string; payload: { draft: Record<string, unknown>; isNew: boolean } };
    assert.equal(draftMsg.kind, "commandDraft");
    assert.equal(draftMsg.payload.isNew, true);
    assert.deepEqual(draftMsg.payload.draft, {
        parent: { id: "g1", label: "收纳器", command: "dir", lockCommand: true },
    });
    panel.dispose();
    resetWebviewPanels();

    controller.edit("c1");
    panel = lastWebviewPanel()!;
    draftMsg = panel.posted.at(-1) as typeof draftMsg;
    assert.equal(draftMsg.payload.isNew, false);
    assert.equal((draftMsg.payload.draft as { label: string }).label, "子按钮");
    assert.equal((draftMsg.payload.draft as { command: string }).command, "other");
    // 编辑子按钮要带上 parent(前端据此隐藏「收纳器」选项并锁命令, 保存时写回 children)
    assert.deepEqual((draftMsg.payload.draft as { parent: unknown }).parent, {
        id: "g1",
        label: "收纳器",
        command: "dir",
        lockCommand: true,
    });
    panel.dispose();
});

test("run: 无参数 / 全固定值 直接发 sendText", async () => {
    await controller.run("b1");
    assert.deepEqual(lastChat(), { kind: "sendText", payload: { text: "/test" } });

    // 收纳器不执行
    const before = chatPosted.length;
    await controller.run("g1");
    assert.equal(chatPosted.length, before);

    // 找不到的 id 不抛错
    await controller.run("nope");
});

test("run(独立窗口): pushMany 一次推全部非 fixed 参数, 答完拼命令; 取消 dropTask", async () => {
    await controller.run("b-panel");
    assert.equal(pushedReqs.length, 1);
    const reqs = pushedReqs[0];
    assert.equal(reqs.length, 2);
    assert.equal(reqs[0].method, "select");
    assert.deepEqual(reqs[0].options, ["add", "write"]);
    assert.equal(reqs[1].method, "input");
    assert.equal(reqs[0].source, "local");
    assert.equal(reqs[0].taskId, reqs[1].taskId);
    assert.ok(String(reqs[0].id).endsWith(":f1"));

    // 非本地 id → 返回 false(交给 pi)
    assert.equal(localHandler!("not-local", { value: "1" }), false);

    assert.equal(localHandler!(reqs[0].id, { value: "add" }), true);
    assert.equal(chatPosted.length, 0, "没答完不能发");
    assert.equal(localHandler!(reqs[1].id, { value: " 42 " }), true);
    assert.deepEqual(lastChat(), { kind: "sendText", payload: { text: "/args add 42" } });
    assert.ok(queueLog.every((x) => !x.startsWith("dropTask")));

    // 取消 → dropTask, 不发命令
    await controller.run("b-panel");
    const reqs2 = pushedReqs[1];
    const countBefore = chatPosted.length;
    assert.equal(localHandler!(reqs2[0].id, { cancelled: true }), true);
    assert.equal(chatPosted.length, countBefore);
    assert.ok(queueLog.some((x) => x === `dropTask:${reqs2[0].taskId}`));
});

test("run(串行): quickPick + inputBox 拼命令; 取消不发", async () => {
    setQuickPickAnswer("y");
    setInputAnswer("42");
    await controller.run("b-serial");
    assert.deepEqual(lastChat(), { kind: "sendText", payload: { text: "/s fixedval y 42" } });

    // 用户取消输入 → 什么都不发
    setInputAnswer(undefined);
    const before = chatPosted.length;
    await controller.run("b-serial");
    assert.equal(chatPosted.length, before);
    setQuickPickAnswer(undefined);
});

test("remove / move: 写回配置 + 清理图标 + 重推", async () => {
    await controller.remove("b-icon");
    const afterRemove = buttonsOnDisk();
    assert.equal(afterRemove.some((x) => x.id === "b-icon"), false);
    // 托管图标文件被清掉
    assert.equal(fs.existsSync(path.join(storageDir, "icons", "pic.png")), false);
    assert.equal(lastChat()?.kind, "railCommands");

    await controller.move("g1", "b1", true);
    assert.deepEqual(buttonsOnDisk().map((x) => x.id).slice(0, 2), ["g1", "b1"]);
    assert.equal(lastChat()?.kind, "railCommands");

    // 跨容器移动 → 不改
    const before = JSON.stringify(buttonsOnDisk());
    await controller.move("c1", "b1", true);
    assert.equal(JSON.stringify(buttonsOnDisk()), before);
});

test("save(配置页): 新建 + 图标物化 + 保存后关面板 + 推 railCommands", async () => {
    const srcIcon = path.join(tmpDir, "my-icon.png");
    fs.writeFileSync(srcIcon, Buffer.from("newicon"));

    controller.newDraft();
    const panel = lastWebviewPanel()!;
    panel.emit({
        kind: "commandSave",
        payload: { item: { label: "新按钮", command: "newcmd", icon: srcIcon } },
    });
    await tick();

    const saved = buttonsOnDisk().find((x) => x.label === "新按钮");
    assert.ok(saved, "新按钮应写入配置");
    assert.ok(saved!.id.length > 0);
    assert.equal(saved!.command, "newcmd");
    assert.match(saved!.icon ?? "", /^icons\/.+\.png$/);
    assert.ok(fs.existsSync(path.join(storageDir, saved!.icon!)));
    assert.equal(panel.disposed, true, "保存成功应关闭配置页");
    assert.equal(lastChat()?.kind, "railCommands");
});

test("save(配置页): 换图标清旧图 / 子按钮父亲约束 / 取消关闭", async () => {
    const srcIcon2 = path.join(tmpDir, "my-icon2.png");
    fs.writeFileSync(srcIcon2, Buffer.from("newicon2"));

    controller.edit("b-icon");
    let panel = lastWebviewPanel()!;
    panel.emit({
        kind: "commandSave",
        payload: {
            item: { id: "b-icon", label: "带图标", command: "ic", icon: srcIcon2 },
        },
    });
    await tick();
    const edited = buttonsOnDisk().find((x) => x.id === "b-icon")!;
    assert.match(edited.icon ?? "", /^icons\/.+\.png$/);
    assert.equal(fs.existsSync(path.join(storageDir, "icons", "pic.png")), false, "旧图标应删掉");
    assert.ok(fs.existsSync(path.join(storageDir, edited.icon!)));

    // 子按钮: 收纳器 lockCommand=true → type 强制 button, command 锁成父的 "dir"
    resetWebviewPanels();
    controller.newDraft("g1");
    panel = lastWebviewPanel()!;
    panel.emit({
        kind: "commandSave",
        payload: { item: { label: "锁死子的", type: "group", command: "hack" }, parentId: "g1" },
    });
    await tick();
    const g1 = buttonsOnDisk().find((x) => x.id === "g1")!;
    const kid = g1.children!.find((x) => x.label === "锁死子的");
    assert.ok(kid);
    assert.equal(kid!.type, "button");
    assert.equal(kid!.command, "dir");

    // 编辑已有子按钮(带 parentId) → 更新 children 里的那一条, 不新增顶层
    resetWebviewPanels();
    controller.edit("c1");
    panel = lastWebviewPanel()!;
    const topBefore = buttonsOnDisk().length;
    panel.emit({
        kind: "commandSave",
        payload: {
            item: { id: "c1", label: "改过的子", command: "hack", type: "button" },
            parentId: "g1",
        },
    });
    await tick();
    assert.equal(buttonsOnDisk().length, topBefore, "不能多出一个顶层按钮");
    const g1After = buttonsOnDisk().find((x) => x.id === "g1")!;
    const editedKid = g1After.children!.find((x) => x.id === "c1")!;
    assert.equal(editedKid.label, "改过的子");
    assert.equal(editedKid.command, "dir", "父收纳器强制命令锁死");

    // 取消 → 关面板, 不改配置
    resetWebviewPanels();
    controller.newDraft();
    panel = lastWebviewPanel()!;
    const before = JSON.stringify(buttonsOnDisk());
    panel.emit({ kind: "commandCancel" });
    assert.equal(panel.disposed, true);
    assert.equal(JSON.stringify(buttonsOnDisk()), before);
});

// ═══════════════════════════════════════════════════════
//  ③ host
// ═══════════════════════════════════════════════════════

test("command-host: 路由取消 / 保存 / 非法 payload 忽略", async () => {
    const calls: string[] = [];
    const handle = createCommandHost({
        closePanel: () => calls.push("close"),
        save: async (item, parentId) => {
            calls.push(`save:${item.label}:${parentId ?? "-"}`);
        },
    });
    handle("commandCancel");
    handle("commandSave", { item: { label: "x" }, parentId: "g1" });
    handle("commandSave", { item: { label: 123 } }); // label 不是 string → 丢
    handle("commandSave"); // 没 payload → 丢
    handle("nope"); // 未知 kind → 只记 warn
    await tick();
    assert.deepEqual(calls, ["close", "save:x:g1"]);
});

test.after(() => {
    resetConfig();
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
