/**
 * 设置领域单元测试
 *   ① settings-host 消息路由(5 个 kind + 非法 payload + 未知 kind)
 *   ② 真实读出/写入(临时 PI_CODING_AGENT_DIR, 不碰用户磁盘)
 *      postSettings / save(拆 defaultModel / 空串删字段 / vscode 分流) / addKey / removeKey
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSettingsHost } from "../../src/view/settings/host.js";
import { createSettingsPoster } from "../../src/view/settings/post.js";
import { createSettingsActions } from "../../src/view/settings/actions.js";
import { listAuth } from "../../src/pi/auth.js";
import { settingsPath } from "../../src/pi/settings.js";
import type { FieldView } from "../../../pub-type/backend-setting-msg.js";
import {
    clearMessages,
    getConfig,
    getErrorMessages,
    getInfoMessages,
    setConfig,
    setWarningAnswer,
} from "./vscode-stub.js";

// ═══════════════════════════════════════════════════════
//  ① 消息路由
// ═══════════════════════════════════════════════════════

test("settings-host: 5 个 kind 路由到对应动作", async () => {
    const calls: string[] = [];
    const handle = createSettingsHost({
        actions: {
            open: () => calls.push("open"),
            reload: () => calls.push("reload"),
            save: async (v) => calls.push(`save:${JSON.stringify(v)}`),
            addKey: async (p, k) => calls.push(`addKey:${p}:${k}`),
            removeKey: async (p) => calls.push(`removeKey:${p}`),
        },
        onReady: () => calls.push("ready"),
    });

    handle("settingsReady");
    handle("reloadSettings");
    handle("saveSettings", { values: { a: 1 } });
    handle("addApiKey", { provider: "p", key: "k" });
    handle("removeAuth", { provider: "p" });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(calls, ["ready", "reload", 'save:{"a":1}', "addKey:p:k", "removeKey:p"]);
});

test("settings-host: 非法 payload 与未知 kind 不抛错、不误触发", async () => {
    const calls: string[] = [];
    const handle = createSettingsHost({
        actions: {
            open: () => calls.push("open"),
            reload: () => calls.push("reload"),
            save: async (v) => calls.push(`save:${JSON.stringify(v)}`),
            addKey: async (p, k) => calls.push(`addKey:${p}:${k}`),
            removeKey: async (p) => calls.push(`removeKey:${p}`),
        },
        onReady: () => calls.push("ready"),
    });

    handle("addApiKey", { provider: "p" }); // 缺 key
    handle("addApiKey", { provider: "p", key: 123 }); // key 不是 string
    handle("removeAuth", {}); // 缺 provider
    handle("nope"); // 未知 kind
    handle("saveSettings"); // 没有 payload → values 缺省为空对象
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(calls, ["save:{}"]);
});

// ═══════════════════════════════════════════════════════
//  ② 真实文件读写(临时 agent 目录)
// ═══════════════════════════════════════════════════════

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-settings-test-"));
const oldEnv = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = tmpDir;

const sessionDirTmp = path.join(tmpDir, "my-sessions");
fs.mkdirSync(sessionDirTmp, { recursive: true });
fs.writeFileSync(
    path.join(tmpDir, "settings.json"),
    JSON.stringify(
        {
            defaultProvider: "old",
            defaultModel: "old-model",
            compaction: "on",
            lastChangelogVersion: "1.0.0",
        },
        null,
        4,
    ),
    "utf8",
);
fs.writeFileSync(
    path.join(tmpDir, "models.json"),
    JSON.stringify({
        providers: {
            "local-model": { models: [{ id: "other" }, { id: "deepseek/v4" }] },
        },
    }),
    "utf8",
);

const posted: Array<{ kind: string; payload: unknown }> = [];
const postSettings = createSettingsPoster({
    post: (kind, payload) => posted.push({ kind, payload }),
    extensionPath: process.cwd(),
});
const lastSettingsPayload = () => {
    const msg = posted.filter((x) => x.kind === "settings").at(-1);
    assert.ok(msg, "还没推过 settings 消息");
    return msg.payload as {
        path: string;
        groups: { title: string; items: FieldView[]; children?: { title: string; items: FieldView[] }[] }[];
        locked: boolean;
        lockReason: string | null;
    };
};
const fieldOf = (key: string): FieldView => {
    const search = (groups: { items: FieldView[]; children?: { title: string; items: FieldView[] }[] }[]): FieldView | undefined => {
        for (const g of groups) {
            const f = g.items.find((x) => x.key === key);
            if (f) return f;
            if (g.children) {
                const c = search(g.children);
                if (c) return c;
            }
        }
        return undefined;
    };
    const hit = search(lastSettingsPayload().groups);
    if (!hit) throw new Error(`没找到设置项 ${key}`);
    return hit;
};

test("postSettings: 现读磁盘 + defaultModel 合成 provider/id + 选项/分组", () => {
    setConfig("pi-bridge", "skills.clickAction", "insert");
    clearMessages();
    postSettings();

    const payload = lastSettingsPayload();
    assert.equal(payload.path, path.join(tmpDir, "settings.json"));
    assert.equal(payload.locked, false);
    assert.equal(payload.lockReason, null);
    assert.ok(payload.groups.length >= 4);

    const dm = fieldOf("defaultModel");
    assert.equal(dm.value, "old/old-model");
    assert.deepEqual(dm.options, [
        { value: "local-model/deepseek/v4", label: "local-model/deepseek/v4" },
        { value: "local-model/other", label: "local-model/other" },
    ]);
    assert.equal(dm.needsRestart, true);
    assert.equal(dm.min, null);
    assert.equal(typeof dm.desc, "string");

    // vscode 作用域的字段从 VS Code 配置读
    const click = fieldOf("pi-bridge.skills.clickAction");
    assert.equal(click.value, "insert");

    // providers 伪键:值给凭据列表(不含原始 key)
    const prov = fieldOf("__providers");
    assert.equal(prov.kind, "providers");
    assert.deepEqual(prov.value, []);
    assert.equal(prov.exists, true);

    // VS Code 设置只能在 VS Code 分组里出现，上面的 pi 分组不能重复
    const nonVscode = payload.groups.filter((g) => g.title !== "VS Code");
    for (const g of nonVscode) {
        assert.equal(
            g.items.some((it) => it.key.startsWith("pi-bridge.")),
            false,
            `pi 分组 ${g.title} 不应含 VS Code 设置`,
        );
    }
});

test("save:拆 defaultModel / 空串删字段 / vscode 分流 / sessionDir 回调", async () => {
    let dirChanged = 0;
    const actions = createSettingsActions({
        postSettings,
        showPanel: () => {},
        onSessionDirChanged: async () => {
            dirChanged += 1;
        },
    });

    const postedBefore = posted.length;
    const acks: Array<{ kind: string; payload: unknown }> = [];
    const actionsWithAck = createSettingsActions({
        postSettings,
        postPanel: (kind, payload) => acks.push({ kind, payload }),
        showPanel: () => {},
        onSessionDirChanged: async () => {
            dirChanged += 1;
        },
    });
    clearMessages();
    await actionsWithAck.save({
        defaultModel: "local-model/deepseek/v4",
        defaultThinkingLevel: "high",
        compaction: "",
        sessionDir: sessionDirTmp,
        "pi-bridge.skills.clickAction": "send",
    });

    const onDisk = JSON.parse(fs.readFileSync(settingsPath(), "utf8")) as Record<string, unknown>;
    assert.equal(onDisk.defaultProvider, "local-model");
    assert.equal(onDisk.defaultModel, "deepseek/v4");
    assert.equal(onDisk.defaultThinkingLevel, "high");
    assert.equal("compaction" in onDisk, false, "空串 = 删掉该字段");
    assert.equal(onDisk.lastChangelogVersion, "1.0.0", "未知字段原样保留");
    assert.equal(onDisk.sessionDir, sessionDirTmp);
    assert.equal("pi-bridge.skills.clickAction" in onDisk, false, "vscode 配置不能写进 pi 的 settings.json");
    assert.equal(getConfig("pi-bridge", "skills.clickAction"), "send");
    assert.equal(dirChanged, 1);
    assert.equal(posted.length, postedBefore, "保存后不整页重推设置");
    assert.deepEqual(acks, [
        {
            kind: "settingsSaved",
            payload: {
                keys: [
                    "defaultModel",
                    "defaultThinkingLevel",
                    "compaction",
                    "sessionDir",
                    "pi-bridge.skills.clickAction",
                ],
            },
        },
    ]);
    const infos = getInfoMessages();
    assert.ok(infos.some((x) => x.includes("设置已保存")));
    assert.ok(infos.some((x) => x.includes("重启")), "含 needsRestart 项要提示重启");
});

test("save: 只有 VS Code 设置时不写 pi settings、不重推设置，只回 settingsSaved", async () => {
    const before = fs.readFileSync(settingsPath(), "utf8");
    let reloaded = 0;
    const acks: Array<{ kind: string; payload: unknown }> = [];
    const actions = createSettingsActions({
        postSettings: () => {
            reloaded += 1;
        },
        postPanel: (kind, payload) => acks.push({ kind, payload }),
        showPanel: () => {},
        onSessionDirChanged: async () => {},
    });
    await actions.save({ "pi-bridge.style.inputMinRows": 9 });
    assert.equal(fs.readFileSync(settingsPath(), "utf8"), before, "不应改 pi settings.json");
    assert.equal(reloaded, 0, "只改 VS Code 设置不应重读重推设置");
    assert.equal(getConfig("pi-bridge", "style.inputMinRows"), 9);
    assert.deepEqual(acks, [
        { kind: "settingsSaved", payload: { keys: ["pi-bridge.style.inputMinRows"] } },
    ]);
});

test("save:目录里查不到的 defaultModel 不写入(保留旧值)", async () => {
    const actions = createSettingsActions({
        postSettings,
        showPanel: () => {},
        onSessionDirChanged: async () => {},
    });
    await actions.save({ defaultModel: "unknown/xyz" });
    const onDisk = JSON.parse(fs.readFileSync(settingsPath(), "utf8")) as Record<string, unknown>;
    assert.equal(onDisk.defaultProvider, "local-model");
    assert.equal(onDisk.defaultModel, "deepseek/v4");
});

test("addKey / removeKey:写的是 auth.json, 删要二次确认", async () => {
    let panelShown = 0;
    const actions = createSettingsActions({
        postSettings,
        showPanel: () => {
            panelShown += 1;
        },
        onSessionDirChanged: async () => {},
    });

    await actions.addKey("local-model", "sk-secret-123456");
    const listed = listAuth();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].provider, "local-model");
    assert.equal(listed[0].type, "api_key");
    assert.equal(listed[0].masked, "sk-s...3456");
    assert.equal(fieldOf("__providers").value instanceof Array, true);

    // 取消确认 → 保留
    setWarningAnswer(undefined);
    await actions.removeKey("local-model");
    assert.equal(listAuth().length, 1);

    // 点「删除」→ 删掉
    setWarningAnswer("删除");
    clearMessages();
    await actions.removeKey("local-model");
    assert.equal(listAuth().length, 0);
    assert.ok(getInfoMessages().some((x) => x.includes("已删除")));
    assert.equal(panelShown, 0, "open 与 addKey 都不应直接 showPanel");
});

test("reload: 只重推, 不改磁盘", () => {
    const actions = createSettingsActions({
        postSettings,
        showPanel: () => {},
        onSessionDirChanged: async () => {},
    });
    const before = posted.length;
    const diskBefore = fs.readFileSync(settingsPath(), "utf8");
    actions.reload();
    assert.equal(posted.length, before + 1);
    assert.equal(fs.readFileSync(settingsPath(), "utf8"), diskBefore);
});

test("patchSettings: 深合并只改目标字段，保留嵌套对象兄弟字段", async () => {
    const raw = fs.readFileSync(settingsPath(), "utf8");
    try {
        fs.writeFileSync(
            settingsPath(),
            JSON.stringify({
                compaction: { enabled: true, reserveTokens: 8000, keepRecentTokens: 1000, extra: "keep" },
                retry: { maxRetries: 3, baseDelayMs: 1000 },
                unknownTop: "keep-me",
            }, null, 4),
            "utf8",
        );
        const actions = createSettingsActions({
            postSettings,
            showPanel: () => {},
            onSessionDirChanged: async () => {},
        });
        await actions.save({ "compaction.enabled": false, "compaction.reserveTokens": 1234 });
        const onDisk = JSON.parse(fs.readFileSync(settingsPath(), "utf8")) as Record<string, unknown>;
        assert.deepEqual(onDisk.compaction, {
            enabled: false,
            reserveTokens: 1234,
            keepRecentTokens: 1000,
            extra: "keep",
        });
        assert.deepEqual(onDisk.retry, { maxRetries: 3, baseDelayMs: 1000 });
        assert.equal(onDisk.unknownTop, "keep-me");
    } finally {
        fs.writeFileSync(settingsPath(), raw, "utf8");
    }
});

test("settings.json 损坏时锁定面板：解析失败不覆盖、不写任何字段", async () => {
    const raw = fs.readFileSync(settingsPath(), "utf8");
    const beforeWidth = getConfig("pi-bridge", "style.inputMinRows");
    try {
        fs.writeFileSync(settingsPath(), "{ broken json", "utf8");
        postSettings();
        const payload = lastSettingsPayload();
        assert.equal(payload.locked, true);
        assert.match(payload.lockReason ?? "", /JSON 解析失败/);

        clearMessages();
        const actions = createSettingsActions({
            postSettings,
            showPanel: () => {},
            onSessionDirChanged: async () => {},
        });
        await actions.save({
            defaultThinkingLevel: "high",
            "pi-bridge.style.inputMinRows": 12,
        });
        assert.equal(fs.readFileSync(settingsPath(), "utf8"), "{ broken json", "坏文件不能被覆盖");
        assert.equal(getConfig("pi-bridge", "style.inputMinRows"), beforeWidth, "锁定期间 VS Code 设置也不写");
        const errors = getErrorMessages();
        assert.ok(errors.some((x) => x.includes("已损坏") && x.includes("锁定")), "应提示已锁定");
    } finally {
        fs.writeFileSync(settingsPath(), raw, "utf8");
    }
});

test.after(() => {
    if (oldEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
});


test("postSettings: VS Code 顶层分组 + 嵌套分类 + 枚举/列表/JSON/布尔", () => {
    setConfig("pi-bridge", "sessions.showFullHistory", true);
    setConfig("pi-bridge", "notice.onAgentDone", "vscode");
    postSettings();
    const payload = lastSettingsPayload();
    const vs = payload.groups.find((g) => g.title === "VS Code");
    assert.ok(vs, "应有 VS Code 顶层分组");
    assert.equal(payload.groups.at(-1)?.title, "VS Code", "VS Code 分组应排在最后");
    assert.ok((vs.children ?? []).length >= 10, "下面应嵌套多个分类");
    const titles = (vs.children ?? []).map((g) => g.title);
    assert.ok(titles.includes("启动"));
    assert.ok(titles.includes("会话"));
    assert.ok(titles.includes("气泡"), "气泡各子分类合并为「气泡」");
    // 输入区：status.itemCount 已移入
    const inputGroup = (vs.children ?? []).find((g) => g.title === "输入区");
    assert.ok(inputGroup?.items.some((x) => x.key === "pi-bridge.status.itemCount"), "status.itemCount 应归入输入区");
    // 下拉板：轮次 / 状态 / 通知 三个分类嵌套在父分类下
    for (const t of ["轮次", "状态", "通知"]) {
        assert.equal(titles.includes(t), false, `${t} 应嵌套在下拉板下`);
    }
    const boardGroup = (vs.children ?? []).find((g) => g.title === "下拉板");
    assert.ok(boardGroup, "应有下拉板父分类");
    assert.deepEqual(
        (boardGroup?.children ?? []).map((g) => g.title),
        ["轮次", "状态", "通知"],
    );
    assert.deepEqual(
        (boardGroup?.children ?? []).map((g) => g.items.map((x) => x.key)),
        [
            ["pi-bridge.progressBoard.closeOnJump"],
            ["pi-bridge.status.priority", "pi-bridge.status.blacklist"],
            [
                "pi-bridge.notice.bufferSize",
                "pi-bridge.style.noticeAutoOpen",
                "pi-bridge.notice.onAgentDone",
            ],
        ],
    );
    assert.ok(titles.indexOf("下拉板") < titles.indexOf("自由按钮容器"), "下拉板应回到靠上的自然位置");
    assert.deepEqual(titles.slice(-2), ["其他", "样式"], "其他与样式固定在最下面");
    const styleGroup = (vs.children ?? []).find((g) => g.title === "样式");
    assert.ok(styleGroup, "设置面板应有嵌套的「样式」父分类");
    assert.deepEqual(
        (styleGroup?.children ?? []).map((g) => g.title),
        ["字号", "宽度", "高度", "间距", "内边距", "圆角", "颜色"],
    );
    assert.equal(titles.includes("宽度"), false, "宽度等属性类应嵌套在样式下");
    // VS Code 里合并成「其他」；设置面板里再嵌套回三个小分类
    assert.equal(titles.includes("Token 总结"), false, "Token 总结已收进其他");
    assert.equal(titles.includes("交互面板"), false, "交互面板已收进其他");
    assert.equal(titles.includes("代码提案"), false, "代码提案已收进其他");
    const otherGroup = (vs.children ?? []).find((g) => g.title === "其他");
    assert.ok(otherGroup, "应有合并后的「其他」父分类");
    assert.deepEqual(
        (otherGroup?.children ?? []).map((g) => g.title),
        ["Token 总结", "交互面板", "代码提案", "翻译"],
    );
    assert.deepEqual(
        (otherGroup?.children ?? []).map((g) => g.items.map((x) => x.key)),
        [
            ["pi-bridge.style.showTokenSummary", "pi-bridge.style.tokenSummaryShareWarnPct"],
            ["pi-bridge.interaction.closeDelay"],
            ["pi-bridge.proposal.requestOnDecision"],
            [
                "pi-bridge.translate.enabled",
                "pi-bridge.translate.endpoint",
                "pi-bridge.translate.autoLatestThinking",
                "pi-bridge.translate.waitBeforeTool",
            ],
        ],
    );
    const translateGroup = (otherGroup?.children ?? []).find((g) => g.title === "翻译");
    assert.equal(fieldOf("pi-bridge.translate.enabled").kind, "boolean");
    assert.equal(fieldOf("pi-bridge.translate.endpoint").kind, "text");
    assert.ok(translateGroup?.items.some((x) => x.key === "pi-bridge.translate.endpoint"));
    // pi 的 settings.json 组里不能再重复出现 pi-bridge.* 字段
    for (const g of payload.groups) {
        if (g.title === "VS Code") continue;
        assert.equal(g.items.some((x) => x.key.startsWith("pi-bridge.")), false, `${g.title} 不应重复 pi-bridge 配置`);
    }
    const full = fieldOf("pi-bridge.sessions.showFullHistory");
    assert.equal(full.kind, "boolean");
    assert.equal(full.value, true, "应读 VS Code 配置当前值");
    const notice = fieldOf("pi-bridge.notice.onAgentDone");
    assert.equal(notice.kind, "select");
    assert.deepEqual(notice.options?.map((o) => o.value), ["off", "vscode", "system"]);
    assert.equal(notice.options?.[1].title, "VS Code 内通知");
    const launchArgs = fieldOf("pi-bridge.launchArgs");
    assert.equal(launchArgs.kind, "list");
    assert.equal(launchArgs.value instanceof Array, true);
    const buttons = fieldOf("pi-bridge.commands.buttons");
    assert.equal(buttons.kind, "json");
    // 宽度规则：inputWidth 等移入规则表，单位/范围在对象描述里
    const widthRules = fieldOf("pi-bridge.style.widthRules");
    assert.equal(widthRules.kind, "rules");
    assert.equal(widthRules.ruleValueKind, "number");
    assert.deepEqual(widthRules.options?.map((o) => o.value), [
        "bubbleWidth", "inputWidth", "cmdRailWidth", "sessionTitleWidth", "status.itemWidth",
    ]);
    const inputWidthOpt = widthRules.options?.find((o) => o.value === "inputWidth");
    assert.equal(inputWidthOpt?.unit, "%");
    assert.equal(inputWidthOpt?.min, 30);
    assert.equal(inputWidthOpt?.max, 100);
    assert.ok((widthRules.value as string[]).includes("inputWidth:80"));
    assert.ok((widthRules.value as string[]).includes("sessionTitleWidth:160"));
    assert.ok((widthRules.value as string[]).includes("status.itemWidth:201"));
    const styleTitles = (styleGroup?.children ?? []).map((g) => g.title);
    for (const t of ["宽度", "高度", "间距", "内边距", "圆角", "颜色"]) {
        assert.ok(styleTitles.includes(t), `样式下应有分类 ${t}`);
    }
    assert.ok(titles.includes("气泡"), "应有分类 气泡");
    assert.equal(titles.includes("顶栏与按钮行"), false, "顶栏与按钮行分类已删除");
    assert.equal(titles.includes("面板:设置"), false, "面板:设置空分类已删除");
    assert.equal(titles.some((t) => t.startsWith("气泡:")), false, "气泡子分类已合并");
    const padGroup = (styleGroup?.children ?? []).find((g) => g.title === "内边距");
    assert.ok(padGroup?.items.some((x) => x.key === "pi-bridge.style.settingsPanelPadX"), "settingsPanelPadX 移入内边距分类");
    const bubbleGroup = (vs.children ?? []).find((g) => g.title === "气泡");
    assert.ok(bubbleGroup?.items.some((x) => x.key === "pi-bridge.style.gapRules"), "气泡规则归入气泡分类");
    assert.ok(bubbleGroup?.items.some((x) => x.key === "pi-bridge.style.railWidth"), "竖线宽度归入气泡分类");
    const progressGroup = (boardGroup?.children ?? []).find((g) => g.title === "轮次");
    assert.ok(progressGroup, "下拉板下应有 轮次 分类");
    const closeOnJump = progressGroup?.items.find((x) => x.key === "pi-bridge.progressBoard.closeOnJump");
    assert.ok(closeOnJump, "应有进度点击后自动收起配置");
    assert.equal(closeOnJump?.kind, "boolean");
    assert.equal(closeOnJump?.value, true);
    // Token 总结的占比标红阈值配置必须出现在设置面板（Token 总结分类）
    const warnPct = fieldOf("pi-bridge.style.tokenSummaryShareWarnPct");
    assert.equal(warnPct.kind, "number");
    assert.equal(warnPct.value, 1);
    assert.equal(warnPct.min, 0);
    assert.equal(warnPct.max, 100);
    // 字号规则：单一配置项，面板渲染成有限对象规则表格（默认值来自代码层）
    const fontRules = fieldOf("pi-bridge.font.rules");
    assert.equal(fontRules.kind, "rules");
    assert.deepEqual(fontRules.options?.map((o) => o.value), ["main", "input", "notice", "settings", "tool", "code"]);
    assert.deepEqual(fontRules.options?.map((o) => o.label), ["main", "input", "notice", "settings", "tool", "code"], "当前显示英文对象标识");
    assert.equal(fontRules.min, -20);
    assert.equal(fontRules.max, 40);
    assert.ok((fontRules.value as string[]).includes("main:1"));
    assert.ok((fontRules.value as string[]).includes("code:3"));
    // 快捷键规则：单一配置项 + 单键表格（对象互斥/按键捕获）
    const shortcutRules = fieldOf("pi-bridge.shortcuts.rules");
    assert.equal(shortcutRules.kind, "rules");
    assert.equal(shortcutRules.ruleValueKind, "key");
    assert.deepEqual(shortcutRules.options?.map((o) => o.value), [
        "sessions", "settings", "skills", "tours", "noticeboard", "fontIncrease", "fontDecrease", "editInput",
    ]);
    assert.deepEqual(shortcutRules.options?.map((o) => o.label), [
        "sessions", "settings", "skills", "tours", "noticeboard", "fontIncrease", "fontDecrease", "editInput",
    ]);
    assert.ok((shortcutRules.value as string[]).includes("sessions:s"));
    assert.ok((shortcutRules.value as string[]).includes("editInput:e"));
    // 间距规则复用同一套规则表格字段
    const gapRules = fieldOf("pi-bridge.style.gapRules");
    assert.equal(gapRules.kind, "rules");
    assert.ok(gapRules.options?.some((o) => o.value === "user>*"));
    assert.ok(gapRules.options?.some((o) => o.value === "user>text"));
    assert.ok((gapRules.value as string[]).includes("user>*:12"));
    const tokenGroup = (otherGroup?.children ?? []).find((g) => g.title === "Token 总结");
    assert.ok(tokenGroup, "其他下应有 Token 总结分类");
    assert.ok(tokenGroup.items.some((x) => x.key === "pi-bridge.style.tokenSummaryShareWarnPct"));
});

test("postSettings: 快捷键规则对象下拉包含已配置自由按钮", () => {
    setConfig("pi-bridge", "commands.buttons", [
        { id: "demo-btn", label: "演示按钮", type: "button", command: "help" },
    ]);
    postSettings();
    const shortcutRules = fieldOf("pi-bridge.shortcuts.rules");
    const opt = shortcutRules.options?.find((o) => o.value === "cmd.demo-btn");
    assert.ok(opt, "自由按钮应进入快捷键动态对象");
    assert.equal(opt?.label, "演示按钮");
});

test("package.json: 翻译是独立的 VS Code 分类，设置面板仍嵌套在「其他」下", () => {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")) as {
        contributes: { configuration: { title?: string; properties?: Record<string, unknown> }[] };
    };
    const groups = pkg.contributes.configuration;
    const translate = groups.find((g) => g.title === "翻译");
    assert.ok(translate, "VS Code 应有独立翻译分类");
    assert.deepEqual(Object.keys(translate.properties ?? {}), [
        "pi-bridge.translate.enabled",
        "pi-bridge.translate.endpoint",
        "pi-bridge.translate.autoLatestThinking",
        "pi-bridge.translate.waitBeforeTool",
    ]);
    const other = groups.find((g) => g.title === "其他");
    assert.ok(other);
    assert.equal(Object.keys(other.properties ?? {}).some((k) => k.startsWith("pi-bridge.translate.")), false);
});
