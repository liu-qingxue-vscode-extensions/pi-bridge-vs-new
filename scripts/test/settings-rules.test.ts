/** 设置面板规则表格纯规则：对象互斥 + 数值校验/回退 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FieldView } from "../../pub-type/backend-setting-msg.js";
import {
    availableRuleOptions,
    canUseRuleKey,
    keyUsedByOthers,
    parseRuleTableRows,
    ruleValueValid,
    serializeRuleTableRows,
} from "../../webview-src/TS/settings-rules-rules.js";
import { FONT_OBJECTS, FONT_RULE_SCHEMA } from "../../src/view/font-rules.js";
import { RULE_LABEL_LANG, ruleObjectDisplayLabel, ruleObjectDisplayTitle } from "../../src/view/rule-config.js";

const field: FieldView = {
    key: "pi-bridge.font.rules",
    label: "font.rules",
    desc: null,
    kind: "rules",
    options: FONT_OBJECTS.map((o) => ({ value: o.id, label: o.label })),
    min: -20,
    max: 40,
    needsRestart: false,
    ruleValueKind: "number",
    value: [],
    exists: true,
};

test("规则表格：下拉候选过滤掉其它行已选对象，保证唯一性", () => {
    const rows = parseRuleTableRows(["main:1", "input:2"], field);
    const opts = availableRuleOptions(rows, 0, field.options ?? []);
    assert.ok(opts.some((o) => o.value === "main"), "当前行自己的对象保留");
    assert.equal(opts.some((o) => o.value === "input"), false, "其它行已选对象不再出现");
    assert.equal(canUseRuleKey(rows, 0, "input"), false);
    assert.equal(canUseRuleKey(rows, 0, "main"), true);

    // 新增行（空 key）不能再选已用对象
    const withBlank = [...rows, { key: "", value: "", lastGood: "" }];
    const blankOpts = availableRuleOptions(withBlank, 2, field.options ?? []);
    assert.deepEqual(blankOpts.map((o) => o.value), ["notice", "settings", "tool", "code"]);
});

test("规则表格：非法/越界值不写入，退回上次有效值", () => {
    assert.equal(ruleValueValid("1", field), true);
    assert.equal(ruleValueValid("-20", field), true);
    assert.equal(ruleValueValid("40", field), true);
    assert.equal(ruleValueValid("", field), false);
    assert.equal(ruleValueValid("abc", field), false);
    assert.equal(ruleValueValid("-21", field), false);
    assert.equal(ruleValueValid("41", field), false);

    const rows = parseRuleTableRows(["main:1", "input:2"], field);
    rows[0].value = "99"; // 越界但 lastGood 仍是 1
    assert.deepEqual(serializeRuleTableRows(rows, field), ["main:1", "input:2"]);
    rows[0].value = "5";
    rows[0].lastGood = "5";
    assert.deepEqual(serializeRuleTableRows(rows, field), ["main:5", "input:2"]);
});

test("规则对象显示语言变量：当前英文只显示 id，中文 label 保留供后续切换", () => {
    assert.equal(RULE_LABEL_LANG, "en");
    const main = FONT_OBJECTS[0];
    assert.equal(main.label, "主字号");
    assert.equal(ruleObjectDisplayLabel(main), "main");
    assert.equal(ruleObjectDisplayTitle(main), undefined);
    assert.equal(FONT_RULE_SCHEMA.options[0].label, "主字号");
    const gapOpt = { id: "user>text", label: "用户 → 正文", description: "用户后接正文的间距" };
    assert.equal(ruleObjectDisplayLabel(gapOpt), "user>text");
});

test("规则表格：快捷键规则按单键校验，重复键退回（不覆盖其它快捷键）", () => {
    const keyField: FieldView = {
        ...field,
        key: "pi-bridge.shortcuts.rules",
        ruleValueKind: "key",
        min: null,
        max: null,
    };
    assert.equal(ruleValueValid("a", keyField), true);
    assert.equal(ruleValueValid("A", keyField), true);
    assert.equal(ruleValueValid("ab", keyField), false);
    assert.equal(ruleValueValid("", keyField), false);
    const rows = parseRuleTableRows(["sessions:s", "settings:,"], keyField);
    assert.deepEqual(rows.map((r) => r.lastGood), ["s", ","]);
    assert.equal(keyUsedByOthers(rows, 0, ","), true);
    assert.equal(keyUsedByOthers(rows, 0, "s"), false);
    assert.equal(keyUsedByOthers(rows, 0, "K"), false);
    rows[0].value = "S";
    assert.deepEqual(serializeRuleTableRows(rows, keyField), ["sessions:s", "settings:,"]);
    rows[0].value = "x";
    rows[0].lastGood = "x";
    assert.deepEqual(serializeRuleTableRows(rows, keyField), ["sessions:x", "settings:,"]);
});

test("规则表格：css 值非空校验、颜色允许留空并保留行", () => {
    const cssField: FieldView = {
        ...field,
        key: "pi-bridge.style.paddingRules",
        ruleValueKind: "css",
        options: [{ value: "bubblePadding", label: "bubblePadding" }],
        value: ["bubblePadding:8px 12px"],
    };
    const cssRows = parseRuleTableRows(cssField.value, cssField);
    assert.equal(ruleValueValid("8px 12px", cssField), true);
    assert.equal(ruleValueValid("  ", cssField), false);
    cssRows[0].value = "4px 6px";
    assert.deepEqual(serializeRuleTableRows(cssRows, cssField), ["bubblePadding:4px 6px"]);

    const colorField: FieldView = {
        ...field,
        key: "pi-bridge.style.colorRules",
        ruleValueKind: "color",
        options: [{ value: "bgUser", label: "bgUser" }, { value: "bashBg", label: "bashBg" }],
        value: ["bgUser:", "bashBg:#000000"],
    };
    const colorRows = parseRuleTableRows(colorField.value, colorField);
    assert.equal(ruleValueValid("", colorField), true);
    assert.deepEqual(serializeRuleTableRows(colorRows, colorField), ["bgUser:", "bashBg:#000000"]);
    colorRows[1].value = "";
    assert.deepEqual(serializeRuleTableRows(colorRows, colorField), ["bgUser:", "bashBg:"]);
});

test("规则表格：对象级单位/范围覆盖全局范围", () => {
    const widthField: FieldView = {
        ...field,
        key: "pi-bridge.style.widthRules",
        min: 0,
        max: 1000,
        options: [
            { value: "inputWidth", label: "inputWidth", unit: "%", min: 30, max: 100 },
            { value: "cmdRailWidth", label: "cmdRailWidth", unit: "px" },
        ],
    };
    assert.equal(ruleValueValid("20", widthField, widthField.options?.[0]), false);
    assert.equal(ruleValueValid("80", widthField, widthField.options?.[0]), true);
    assert.equal(ruleValueValid("20", widthField, widthField.options?.[1]), true);
    assert.equal(ruleValueValid("20", widthField), true, "不传对象元数据时用全局范围");
});
