/** 思考结束→工具调用前的等待翻译闸门纯规则 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    WAIT_TRANSLATE_GATE_TITLE,
    buildWaitTranslateGateMessage,
    gatedToolCallIds,
    isWaitTranslateGateTitle,
    shouldHoldToolResultForTranslation,
} from "../../src/bridge/translate-gate.js";

test("gatedToolCallIds：只圈出思考之后出现的工具调用", () => {
    assert.deepEqual(
        gatedToolCallIds([
            { type: "thinking", thinking: "想一想" },
            { type: "toolCall", id: "call_1", name: "bash" },
        ]),
        ["call_1"],
    );
    assert.deepEqual(
        gatedToolCallIds([
            { type: "thinking", thinking: "想一想" },
            { type: "text", text: "说明" },
            { type: "toolCall", id: "a" },
            { type: "toolCall", id: "b" },
        ]),
        ["a", "b"],
    );
    assert.deepEqual(gatedToolCallIds([{ type: "text", text: "hi" }, { type: "toolCall", id: "a" }]), []);
    assert.deepEqual(gatedToolCallIds([{ type: "thinking", thinking: "x" }, { type: "text", text: "done" }]), []);
    assert.deepEqual(gatedToolCallIds("not-array"), []);
});

test("等待翻译闸门的标题标识与提示文案", () => {
    assert.equal(isWaitTranslateGateTitle(WAIT_TRANSLATE_GATE_TITLE), true);
    assert.equal(isWaitTranslateGateTitle("别的"), false);
    const msg = buildWaitTranslateGateMessage("bash");
    assert.match(msg, /bash/);
    assert.match(msg, /已执行完成/);
    assert.match(msg, /确定/);
    assert.match(msg, /取消/);
});

test("等翻译闸门只在开关开启且翻译进行中时卡住", () => {
    assert.equal(shouldHoldToolResultForTranslation(true, true), true);
    assert.equal(shouldHoldToolResultForTranslation(true, false), false);
    assert.equal(shouldHoldToolResultForTranslation(false, true), false);
    assert.equal(shouldHoldToolResultForTranslation(false, false), false);
});
