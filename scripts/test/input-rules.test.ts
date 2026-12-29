/**
 * 输入区纯规则单测：固定原 input.ts 注释/迭代约定，防重构回归。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    isPromptGateAllowed,
    parseHoverExpand,
    parseShareWarn,
    parseStatusItemCount,
    parseStringArray,
    sendButtonState,
    shouldExitInputOnEscape,
    shouldShowOverflowScroll,
    buildInputPlaceholder,
} from "../../webview-src/TS/chat/input/rules.js";

test("sendButtonState: 发送按钮双重身份（空闲发送 / 忙碌中断 / 压缩单独提示）", () => {
    assert.deepEqual(sendButtonState(false, false), { busy: false, title: "发送 (Enter)" });
    assert.deepEqual(sendButtonState(true, false), { busy: true, title: "点击中断" });
    assert.deepEqual(sendButtonState(false, true), { busy: true, title: "点击中断压缩" });
    assert.deepEqual(sendButtonState(true, true), { busy: true, title: "点击中断" });
});

test("shouldShowOverflowScroll: 以真实 scrollHeight 为准，+1 容错子像素", () => {
    assert.equal(shouldShowOverflowScroll(100, 100), false);
    assert.equal(shouldShowOverflowScroll(101, 100), false);
    assert.equal(shouldShowOverflowScroll(102, 100), true);
});

test("isPromptGateAllowed: 只有显式 allowed=false 才锁", () => {
    assert.equal(isPromptGateAllowed({}), true);
    assert.equal(isPromptGateAllowed({ allowed: true }), true);
    assert.equal(isPromptGateAllowed({ allowed: false }), false);
});

test("parseHoverExpand: 默认 tokenSummary；坏 JSON/非数组回默认；只保留字符串项", () => {
    assert.deepEqual(parseHoverExpand({}), ["tokenSummary"]);
    assert.deepEqual(parseHoverExpand({ "--pi-hover-expand": "not json" }), ["tokenSummary"]);
    assert.deepEqual(parseHoverExpand({ "--pi-hover-expand": "{}" }), ["tokenSummary"]);
    assert.deepEqual(parseHoverExpand({ "--pi-hover-expand": "[]" }), []);
    assert.deepEqual(parseHoverExpand({ "--pi-hover-expand": '["tool", 1, "thinking"]' }), ["tool", "thinking"]);
});

test("parseShareWarn: 缺省/非法/负数回 1；0 合法", () => {
    assert.equal(parseShareWarn({}), 1);
    assert.equal(parseShareWarn({ "--pi-token-summary-share-warn": "abc" }), 1);
    assert.equal(parseShareWarn({ "--pi-token-summary-share-warn": "-1" }), 1);
    assert.equal(parseShareWarn({ "--pi-token-summary-share-warn": "0" }), 0);
    assert.equal(parseShareWarn({ "--pi-token-summary-share-warn": "2.5" }), 2.5);
});

test("parseStatusItemCount: 正有限数保留，否则默认 4", () => {
    assert.equal(parseStatusItemCount({ "--pi-status-items": "0" }), 4);
    assert.equal(parseStatusItemCount({ "--pi-status-items": "abc" }), 4);
    assert.equal(parseStatusItemCount({ "--pi-status-items": "6" }), 6);
});

test("parseStringArray: 坏 JSON/非数组回退，只保留字符串项", () => {
    assert.deepEqual(parseStringArray(undefined), []);
    assert.deepEqual(parseStringArray("bad"), []);
    assert.deepEqual(parseStringArray("{}"), []);
    assert.deepEqual(parseStringArray('["a", 2, "b"]'), ["a", "b"]);
    assert.deepEqual(parseStringArray("bad", ["x"]), ["x"]);
});

test("shouldExitInputOnEscape: 被消费或输入法组词时不退出；无人消费时退出输入框", () => {
    assert.equal(shouldExitInputOnEscape(false, false), true);
    assert.equal(shouldExitInputOnEscape(false, true), false);
    assert.equal(shouldExitInputOnEscape(true, false), false);
    assert.equal(shouldExitInputOnEscape(true, true), false);
});

test("输入框 placeholder：基础提示 + 编辑输入框快捷键", () => {
    assert.equal(buildInputPlaceholder("e"), "Enter 发送，Shift+Enter 换行；焦点在 chat 时，e 键打开编辑器");
    assert.equal(buildInputPlaceholder(""), "Enter 发送，Shift+Enter 换行");
    assert.equal(buildInputPlaceholder("  "), "Enter 发送，Shift+Enter 换行");
});
