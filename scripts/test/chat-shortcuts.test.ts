/** chat 区快捷键纯规则单测（焦点在 chat 且非输入框） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveChatShortcut } from "../../webview-src/TS/chat/shortcuts-rules.js";
import { DEFAULT_CHAT_SHORTCUTS } from "../../src/bridge/shortcut-config.js";
import { cycleNoticeTab } from "../../webview-src/TS/chat/noticeboard/rules.js";

const base = {
    key: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    editable: false,
    composing: false,
    boardOpen: false,
};

test("chat shortcuts: s / , / n 在 chat 非输入焦点生效", () => {
    assert.equal(resolveChatShortcut({ ...base, key: "s" }), "openSessions");
    assert.equal(resolveChatShortcut({ ...base, key: "S" }), "openSessions");
    assert.equal(resolveChatShortcut({ ...base, key: "," }), "openSettings");
    assert.equal(resolveChatShortcut({ ...base, key: "n" }), "toggleBoard");
});

test("chat shortcuts: 输入框/输入法/修饰键不触发普通快捷键", () => {
    assert.equal(resolveChatShortcut({ ...base, key: "s", editable: true }), null);
    assert.equal(resolveChatShortcut({ ...base, key: "s", composing: true }), null);
    assert.equal(resolveChatShortcut({ ...base, key: "s", ctrlKey: true }), null);
    assert.equal(resolveChatShortcut({ ...base, key: "s", altKey: true }), null);
    assert.equal(resolveChatShortcut({ ...base, key: "s", metaKey: true }), null);
});

test("chat shortcuts: Tab 仅在下拉板展开时循环标签", () => {
    assert.equal(resolveChatShortcut({ ...base, key: "Tab", boardOpen: true }), "cycleBoardTab");
    assert.equal(resolveChatShortcut({ ...base, key: "Tab", shiftKey: true, boardOpen: true }), "cycleBoardTab");
    assert.equal(resolveChatShortcut({ ...base, key: "Tab", boardOpen: false }), null);
    assert.equal(resolveChatShortcut({ ...base, key: "Tab", editable: true, boardOpen: true }), null);
    assert.equal(resolveChatShortcut({ ...base, key: "Tab", ctrlKey: true, boardOpen: true }), null);
});

test("cycleNoticeTab: 通知 → 状态 → 进度循环", () => {
    assert.equal(cycleNoticeTab("notices", 1), "status");
    assert.equal(cycleNoticeTab("status", 1), "progress");
    assert.equal(cycleNoticeTab("progress", 1), "notices");
    assert.equal(cycleNoticeTab("notices", -1), "progress");
    assert.equal(cycleNoticeTab("status", -1), "notices");
});

test("resolveChatShortcut: 已配置自由按钮", () => {
    const cfg = {
        ...DEFAULT_CHAT_SHORTCUTS,
        freeButtons: { b1: "1", b2: "x" },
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
    assert.deepEqual(resolveChatShortcut({ ...base, key: "1" }, cfg), { kind: "runFreeButton", id: "b1" });
    assert.deepEqual(resolveChatShortcut({ ...base, key: "X" }, cfg), { kind: "runFreeButton", id: "b2" });
    assert.equal(resolveChatShortcut({ ...base, key: "1", editable: true }, cfg), null);
});
