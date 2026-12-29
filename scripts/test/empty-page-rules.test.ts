/** 空会话页纯规则：快捷键表截断 / 轮换提示过滤 / 索引 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    MAX_EMPTY_SHORTCUT_ROWS,
    buildShortcutTable,
    filterRotatingTips,
    nextTipIndex,
} from "../../webview-src/TS/chat/empty-page/rules.js";

test("快捷键映射表：超出上限截断并记录隐藏数量", () => {
    const entries = Array.from({ length: MAX_EMPTY_SHORTCUT_ROWS + 3 }, (_, i) => ({
        id: `a${i}`,
        label: `动作${i}`,
        description: "",
        key: String(i),
    }));
    const table = buildShortcutTable(entries);
    assert.equal(table.rows.length, MAX_EMPTY_SHORTCUT_ROWS);
    assert.equal(table.hiddenCount, 3);
    assert.deepEqual(buildShortcutTable(entries.slice(0, 2)).rows.map((r) => r.id), ["a0", "a1"]);
});

test("轮换提示过滤：排除快捷键配置和已展示对象 id", () => {
    const tips = [
        { id: "pi-bridge.style.widthRules", title: "style.widthRules" },
        { id: "pi-bridge.shortcuts.rules", title: "shortcuts.rules" },
        { id: "sessions", title: "sessions" },
        { id: "pi:compaction.enabled", title: "自动压缩" },
    ];
    const out = filterRotatingTips(tips, ["sessions"]);
    assert.deepEqual(out.map((t) => t.id), ["pi-bridge.style.widthRules", "pi:compaction.enabled"]);
});

test("轮换索引循环", () => {
    assert.equal(nextTipIndex(0, 3), 1);
    assert.equal(nextTipIndex(2, 3), 0);
    assert.equal(nextTipIndex(5, 0), 0);
});
