/**
 * 通知面板纯规则单测：把原 noticeboard.ts 的注释约定固定下来
 * （高度夹紧 / 锁定展开 / 外部点击 / 手势阈值 / tab 归一化）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    DRAG_THRESHOLD,
    MIN_PANEL_HEIGHT,
    clampPanelHeight,
    normalizeNoticeHeights,
    normalizeNoticeTab,
    passedDragThreshold,
    resolveExpandedTarget,
    shouldCloseOnOutsideClick,
    shouldToggleOnTriggerClick,
} from "../../webview-src/TS/chat/noticeboard/rules.js";

test("normalizeNoticeTab: 认 status/progress，其余归 notices", () => {
    assert.equal(normalizeNoticeTab("status"), "status");
    assert.equal(normalizeNoticeTab("progress"), "progress");
    assert.equal(normalizeNoticeTab("notices"), "notices");
    assert.equal(normalizeNoticeTab("bogus"), "notices");
    assert.equal(normalizeNoticeTab(undefined), "notices");
});

test("normalizeNoticeHeights: 非法/非正高度归 null，合法取整", () => {
    assert.deepEqual(normalizeNoticeHeights({ notices: 120.6, status: 0, progress: 88.4 }), { notices: 121, status: null, progress: 88 });
    assert.deepEqual(normalizeNoticeHeights({ notices: Number.NaN, status: "200" }), { notices: null, status: null, progress: null });
    assert.deepEqual(normalizeNoticeHeights(null), { notices: null, status: null, progress: null });
});

test("clampPanelHeight: 下限 80 / 视口底部留 60 / 结果取整", () => {
    assert.equal(clampPanelHeight(20, 100, 800), MIN_PANEL_HEIGHT);
    assert.equal(clampPanelHeight(120.4, 100, 800), 120);
    assert.equal(clampPanelHeight(2000, 100, 800), 640);
    // 顶栏在视口外（top 负）时按 0 算
    assert.equal(clampPanelHeight(999, -20, 800), 740);
});

test("resolveExpandedTarget: 锁定展开时拒绝普通收起，force 可以强收", () => {
    assert.equal(resolveExpandedTarget(false, undefined, false, false), true);
    assert.equal(resolveExpandedTarget(true, undefined, false, false), false);
    assert.equal(resolveExpandedTarget(true, false, true, false), true, "锁定 + 普通收起应保持展开");
    assert.equal(resolveExpandedTarget(true, false, true, true), false, "force 强收允许关闭");
    assert.equal(resolveExpandedTarget(false, true, true, false), true);
});

test("shouldToggleOnTriggerClick: 已展开且锁定时顶栏点击不收起", () => {
    assert.equal(shouldToggleOnTriggerClick(false, false), true);
    assert.equal(shouldToggleOnTriggerClick(true, false), true);
    assert.equal(shouldToggleOnTriggerClick(true, true), false);
});

test("shouldCloseOnOutsideClick: 面板内/工具栏/顶栏/锁定都不收起", () => {
    const base = {
        expanded: true,
        pinned: false,
        insidePanel: false,
        insideToolbar: false,
        insideStatusBar: false,
    };
    assert.equal(shouldCloseOnOutsideClick(base), true);
    assert.equal(shouldCloseOnOutsideClick({ ...base, expanded: false }), false);
    assert.equal(shouldCloseOnOutsideClick({ ...base, pinned: true }), false);
    assert.equal(shouldCloseOnOutsideClick({ ...base, insidePanel: true }), false);
    assert.equal(shouldCloseOnOutsideClick({ ...base, insideToolbar: true }), false);
    assert.equal(shouldCloseOnOutsideClick({ ...base, insideStatusBar: true }), false);
});

test("passedDragThreshold: 达到阈值 28px 才切换", () => {
    assert.equal(passedDragThreshold(DRAG_THRESHOLD - 1), false);
    assert.equal(passedDragThreshold(DRAG_THRESHOLD), true);
    assert.equal(passedDragThreshold(DRAG_THRESHOLD + 10), true);
});
