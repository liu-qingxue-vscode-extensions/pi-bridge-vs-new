/**
 * CollapseRule 单元测试 —— 折叠规则解析 + 命中判定
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setConfig, resetConfig } from "./vscode-stub.js";
import { vsSettings } from "../../src/vs-settings.js";
import { CollapseRule } from "../../src/view/debug/rule.js";
import type { PiAllEvent } from "../../src/types/pi-type.js";

function setRules(rules: string[]): void {
    resetConfig();
    setConfig("pi-bridge", "debug.collapse", rules);
    vsSettings.refresh();
}

/** message_update 事件(只填判定要用的字段) */
function upd(assistantType: string): PiAllEvent {
    return { type: "message_update", assistantMessageEvent: { type: assistantType, delta: "x" } } as PiAllEvent;
}

test("纯 type 规则: message_update 整类折叠", () => {
    setRules(["message_update"]);
    const r = new CollapseRule();
    assert.equal(r.check(upd("text_delta")), "message_update");
    assert.equal(r.check(upd("thinking_delta")), "message_update");
    assert.equal(r.check({ type: "message_start" } as PiAllEvent), undefined);
});

test("路径=值 规则: 精确匹配; 而且连续检查不会把规则改坏(回归)", () => {
    setRules(["message_update:assistantMessageEvent.type=text_delta"]);
    const r = new CollapseRule();
    // 连续三次都应命中(旧实现里 childField.pop() 会把路径吃掉)
    for (let i = 0; i < 3; i++) {
        assert.equal(r.check(upd("text_delta")), "message_update › type=text_delta");
    }
    assert.equal(r.check(upd("thinking_delta")), undefined);
});

test("路径(无值)规则: 取得到标量就算命中", () => {
    setRules(["message_update:assistantMessageEvent.type"]);
    const r = new CollapseRule();
    assert.equal(r.check(upd("text_delta")), "message_update › type=text_delta");
    assert.equal(r.check(upd("toolcall_delta")), "message_update › type=toolcall_delta");
});

test("多条规则: 先匹配到的先生效", () => {
    setRules(["message_update:assistantMessageEvent.type=text_delta", "message_update"]);
    const r = new CollapseRule();
    assert.equal(r.check(upd("text_delta")), "message_update › type=text_delta");
    assert.equal(r.check(upd("thinking_delta")), "message_update");
});

test("非法规则被忽略, 不抛错", () => {
    setRules(["", "nonsense", "not_a_type:x", "message_update:bad path", "message_update:=v", "message_update:a..b=x"]);
    const r = new CollapseRule();
    assert.equal(r.check(upd("text_delta")), undefined);
});

test("默认配置(空) → 什么都不折", () => {
    setRules([]);
    const r = new CollapseRule();
    assert.equal(r.check(upd("text_delta")), undefined);
});
