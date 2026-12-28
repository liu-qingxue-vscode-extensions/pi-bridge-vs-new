/** 面板内关闭快捷键纯规则 + chat 快捷键新增技能/剧本键 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPanelCloseShortcut } from "../../webview-src/TS/panel-shortcut-rules.js";
import { resolveChatShortcut } from "../../webview-src/TS/chat/shortcuts-rules.js";

const base = {
    key: "",
    expected: "s",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    editable: false,
    composing: false,
};

test("panel shortcut: 面板聚焦按同一个键命中，输入框/修饰键/输入法不命中", () => {
    assert.equal(matchPanelCloseShortcut({ ...base, key: "s" }), true);
    assert.equal(matchPanelCloseShortcut({ ...base, key: "S" }), true);
    assert.equal(matchPanelCloseShortcut({ ...base, expected: ",", key: "," }), true);
    assert.equal(matchPanelCloseShortcut({ ...base, key: "s", editable: true }), false);
    assert.equal(matchPanelCloseShortcut({ ...base, key: "s", composing: true }), false);
    assert.equal(matchPanelCloseShortcut({ ...base, key: "s", ctrlKey: true }), false);
    assert.equal(matchPanelCloseShortcut({ ...base, key: "s", altKey: true }), false);
    assert.equal(matchPanelCloseShortcut({ ...base, key: "x" }), false);
});

test("chat shortcuts: k / t 打开技能与剧本面板", () => {
    const chatBase = {
        key: "",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        editable: false,
        composing: false,
        boardOpen: false,
    };
    assert.equal(resolveChatShortcut({ ...chatBase, key: "k" }), "openSkills");
    assert.equal(resolveChatShortcut({ ...chatBase, key: "t" }), "openTours");
});
