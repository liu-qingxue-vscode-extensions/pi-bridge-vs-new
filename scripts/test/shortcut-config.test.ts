/** 快捷键配置纯规则：单键校验、默认值、非法回退 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    COMMANDS_BUTTONS_CONFIG_KEY,
    DEFAULT_CHAT_SHORTCUTS,
    DEFAULT_SHORTCUT_RULES,
    SHORTCUT_OBJECTS,
    SHORTCUT_RULE_CONFIG_KEY,
    SHORTCUT_RULE_SCHEMA,
    adjustMainFont,
    flattenConfiguredButtons,
    freeButtonShortcutId,
    normalizeSingleKey,
    parseChatShortcutRules,
    readChatShortcutConfig,
    shortcutRuleSchemaFor,
    withShortcutHint,
} from "../../src/bridge/shortcut-config.js";
import { resolveChatShortcut } from "../../webview-src/TS/chat/shortcuts-rules.js";

test("normalizeSingleKey: 只接受单个非空白字符，字母小写，非法回退", () => {
    assert.equal(normalizeSingleKey("S", "x"), "s");
    assert.equal(normalizeSingleKey(",", "x"), ",");
    assert.equal(normalizeSingleKey("ab", "x"), "x");
    assert.equal(normalizeSingleKey("", "x"), "x");
    assert.equal(normalizeSingleKey(" ", "x"), "x");
    assert.equal(normalizeSingleKey(123, "x"), "x");
});

test("readChatShortcutConfig: 单一规则配置，未配置回默认，合法单键覆盖", () => {
    assert.equal(SHORTCUT_RULE_CONFIG_KEY, "pi-bridge.shortcuts.rules");
    assert.deepEqual(readChatShortcutConfig(() => undefined), DEFAULT_CHAT_SHORTCUTS);
    const cfg = readChatShortcutConfig((key) => {
        if (key === COMMANDS_BUTTONS_CONFIG_KEY) return [];
        assert.equal(key, SHORTCUT_RULE_CONFIG_KEY);
        return ["sessions:a", "settings:too-long", "noticeboard:M"];
    });
    assert.deepEqual(cfg, { ...DEFAULT_CHAT_SHORTCUTS, sessions: "a", noticeboard: "m" });
});

test("自由按钮：递归拍平、跳过收纳器；快捷键规则动态加对象", () => {
    const raw = [
        {
            id: "grp",
            label: "模式",
            type: "group",
            children: [
                { id: "b1", label: "标准", type: "button", command: "mode" },
                { id: "b2", label: "完整", type: "button", command: "mode" },
            ],
        },
        { id: "b3", label: "单按钮", type: "button", command: "help" },
    ];
    const buttons = flattenConfiguredButtons(raw);
    assert.deepEqual(buttons.map((b) => b.id), ["b1", "b2", "b3"]);
    const schema = shortcutRuleSchemaFor(buttons);
    assert.ok(schema.options.some((o) => o.id === freeButtonShortcutId("b1") && o.label === "标准"));

    const cfg = readChatShortcutConfig((key) => {
        if (key === COMMANDS_BUTTONS_CONFIG_KEY) return raw;
        return ["sessions:s", "cmd.b1:9", "cmd.b3:q"];
    });
    assert.deepEqual(cfg.freeButtons, { b1: "9", b3: "q" });
});

test("快捷键规则 schema: 有限对象、单键值、代码默认层", () => {
    assert.deepEqual(SHORTCUT_OBJECTS.map((o) => o.id), [
        "sessions", "settings", "skills", "tours", "noticeboard", "fontIncrease", "fontDecrease", "editInput",
    ]);
    assert.equal(SHORTCUT_RULE_SCHEMA.value.kind, "key");
    assert.deepEqual(DEFAULT_SHORTCUT_RULES, [
        "sessions:s", "settings:,", "skills:k", "tours:t",
        "noticeboard:n", "fontIncrease:+", "fontDecrease:-", "editInput:e",
    ]);
    assert.deepEqual(parseChatShortcutRules([]).config, DEFAULT_CHAT_SHORTCUTS);
    const r = parseChatShortcutRules(["sessions:A", "skills:??", "settings::", "editInput:e"]);
    assert.equal(r.config.sessions, "a");
    assert.equal(r.config.settings, ":");
    assert.equal(r.config.skills, "k");
    assert.deepEqual(r.bad, ["skills:??"]);
});

test("resolveChatShortcut: 使用自定义单键配置", () => {
    const cfg = {
        ...DEFAULT_CHAT_SHORTCUTS,
        sessions: "a",
        settings: "b",
        skills: "c",
        tours: "d",
        noticeboard: "e",
    };
    const base = {
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        editable: false,
        composing: false,
        boardOpen: false,
    };
    assert.equal(resolveChatShortcut({ ...base, key: "a" }, cfg), "openSessions");
    assert.equal(resolveChatShortcut({ ...base, key: "b" }, cfg), "openSettings");
    assert.equal(resolveChatShortcut({ ...base, key: "c" }, cfg), "openSkills");
    assert.equal(resolveChatShortcut({ ...base, key: "d" }, cfg), "openTours");
    assert.equal(resolveChatShortcut({ ...base, key: "e" }, cfg), "toggleBoard");
    assert.equal(resolveChatShortcut({ ...base, key: "s" }, cfg), null);
});

test("adjustMainFont: 步长 1，范围 -20..40", () => {
    assert.equal(adjustMainFont(0, 1), 1);
    assert.equal(adjustMainFont(0, -1), -1);
    assert.equal(adjustMainFont(-20, -1), -20);
    assert.equal(adjustMainFont(40, 1), 40);
});

test("resolveChatShortcut: + / = 增大主字号，- 减小主字号", () => {
    const base = {
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        editable: false,
        composing: false,
        boardOpen: false,
    };
    assert.equal(resolveChatShortcut({ ...base, key: "+", shiftKey: true }), "fontIncrease");
    assert.equal(resolveChatShortcut({ ...base, key: "=" }), "fontIncrease");
    assert.equal(resolveChatShortcut({ ...base, key: "-" }), "fontDecrease");
    assert.equal(resolveChatShortcut({ ...base, key: "+", editable: true }), null);
});

test("resolveChatShortcut: e 打开输入编辑虚拟文件", () => {
    const base = {
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        editable: false,
        composing: false,
        boardOpen: false,
    };
    assert.equal(resolveChatShortcut({ ...base, key: "e" }), "editInput");
    assert.equal(resolveChatShortcut({ ...base, key: "e", editable: true }), null);
});

test("withShortcutHint: 按钮悬停提示追加快捷键", () => {
    assert.equal(withShortcutHint("会话管理", "s"), "会话管理（快捷键 s）");
    assert.equal(withShortcutHint("设置", ","), "设置（快捷键 ,）");
    assert.equal(withShortcutHint("设置", ""), "设置");
});
