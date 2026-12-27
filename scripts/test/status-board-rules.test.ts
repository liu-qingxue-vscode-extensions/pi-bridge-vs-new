/**
 * 状态标签页纯规则单测（分组/锁定顺序/拖拽落点）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    insertAtSlot,
    lockedOrderChanged,
    mergeLockedPriority,
    slotFromMids,
    splitStatusGroups,
} from "../../webview-src/TS/chat/status-board/rules.js";

test("splitStatusGroups: 配置驱动 locked/disabled，已注册未配置进 pending", () => {
    const registered = [
        { key: "a", text: "A" },
        { key: "b", text: "B" },
        { key: "c", text: null },
    ];
    const g = splitStatusGroups(registered, ["b", "ghost", "b"], ["c", "ghost2"]);
    assert.deepEqual(g.locked.map((x) => [x.key, x.present]), [["b", true], ["ghost", false]]);
    assert.deepEqual(g.pending.map((x) => x.key), ["a"]);
    assert.deepEqual(g.disabled.map((x) => x.key), ["c", "ghost2"]);
    // 黑名单优先于 priority
    const conflict = splitStatusGroups(registered, ["a"], ["a"]);
    assert.deepEqual(conflict.locked, []);
    assert.deepEqual(conflict.disabled.map((x) => x.key), ["a"]);
});

test("splitStatusGroups: 已注册但只在 blacklist 集合里的防御路径", () => {
    const registered = [{ key: "x", text: "X" }];
    const g = splitStatusGroups(registered, [], ["x", "x"]);
    assert.deepEqual(g.disabled.map((x) => x.key), ["x"]);
});

test("mergeLockedPriority: 保留未展示 priority 项、去重、可见顺序在前", () => {
    const next = mergeLockedPriority(["b", "a", "b"], ["a", "ghost", "b", "hidden"], ["a", "b"]);
    assert.deepEqual(next, ["b", "a", "ghost", "hidden"]);
});

test("slotFromMids / insertAtSlot / lockedOrderChanged", () => {
    assert.equal(slotFromMids([10, 30, 50], 5), 0);
    assert.equal(slotFromMids([10, 30, 50], 30), 2);
    assert.equal(slotFromMids([10, 30, 50], 99), 3);
    assert.deepEqual(insertAtSlot(["a", "c"], 1, "b"), ["a", "b", "c"]);
    assert.deepEqual(insertAtSlot(["a"], 99, "z"), ["a", "z"]);
    assert.equal(lockedOrderChanged(["a", "b"], ["a", "b"]), false);
    assert.equal(lockedOrderChanged(["a", "b"], ["b", "a"]), true);
    assert.equal(lockedOrderChanged(["a"], ["a", "b"]), true);
});
