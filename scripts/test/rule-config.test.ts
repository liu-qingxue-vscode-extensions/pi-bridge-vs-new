/** 通用规则配置：有限对象、分层默认值、重复覆盖、序列化 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRuleConfig, withRuleValue, type RuleConfigSchema } from "../../src/view/rule-config.js";

const schema: RuleConfigSchema = {
    options: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
        { id: "c", label: "C" },
    ],
    value: { kind: "number", min: -10, max: 10, step: 1 },
    baseDefault: 0,
    codeDefaults: ["a:1", "b:2"],
};

test("规则配置：空/缺省使用代码默认层；未给代码默认的对象用 baseDefault", () => {
    for (const empty of [undefined, null, []]) {
        const r = parseRuleConfig(empty, schema);
        assert.deepEqual(r.bad, []);
        assert.deepEqual(r.values, { a: 1, b: 2, c: 0 });
    }
});

test("规则配置：用户配置层覆盖代码默认层，且不抹掉未覆盖对象", () => {
    const r = parseRuleConfig(["a:5", "c:-3"], schema);
    assert.deepEqual(r.bad, []);
    assert.deepEqual(r.values, { a: 5, b: 2, c: -3 });
    assert.deepEqual(r.configured, { a: 5, c: -3 });
    assert.deepEqual(r.code, { a: 1, b: 2 });
});

test("规则配置：同对象重复后者覆盖；未知对象/坏格式/越界进 bad", () => {
    const r = parseRuleConfig(["a:3", "a:4", "x:1", "b", "b:x", "b:11", "c:-11", "  "], schema);
    assert.deepEqual(r.bad, ["x:1", "b", "b:x", "b:11", "c:-11"]);
    assert.deepEqual(r.values, { a: 4, b: 2, c: 0 });
});

test("withRuleValue：保留其它用户项，不把代码默认层展开写入", () => {
    const next = withRuleValue([], schema, "a", 7);
    assert.deepEqual(next, ["a:7"]);
    assert.deepEqual(parseRuleConfig(next, schema).values, { a: 7, b: 2, c: 0 });

    const next2 = withRuleValue(["c:3"], schema, "b", 9);
    assert.deepEqual(next2, ["b:9", "c:3"]);
});

test("规则配置：key 值类型只接受单键，字母转小写，代码默认层补齐", () => {
    const keySchema: RuleConfigSchema = {
        options: [
            { id: "open", label: "打开" },
            { id: "close", label: "关闭" },
        ],
        value: { kind: "key" },
        baseDefault: "",
        codeDefaults: ["open:o"],
    };
    assert.deepEqual(parseRuleConfig([], keySchema).values, { open: "o", close: "" });
    const r = parseRuleConfig(["open:O", "close:,"], keySchema);
    assert.deepEqual(r.bad, []);
    assert.deepEqual(r.values, { open: "o", close: "," });
    const bad = parseRuleConfig(["open:xx", "close::"], keySchema);
    assert.deepEqual(bad.bad, ["open:xx"]);
    assert.deepEqual(bad.values, { open: "o", close: ":" });
    assert.deepEqual(withRuleValue([], keySchema, "close", "x"), ["close:x"]);
});

test("规则配置：css/color 值类型与对象级范围/单位元数据", () => {
    const cssSchema: RuleConfigSchema = {
        options: [{ id: "bubblePadding", label: "气泡内边距" }],
        value: { kind: "css" },
        baseDefault: "",
        codeDefaults: ["bubblePadding:8px 12px"],
    };
    assert.deepEqual(parseRuleConfig([], cssSchema).values, { bubblePadding: "8px 12px" });
    assert.deepEqual(parseRuleConfig(["bubblePadding:4px 6px"], cssSchema).values, { bubblePadding: "4px 6px" });
    assert.deepEqual(parseRuleConfig(["bubblePadding:"], cssSchema).bad, ["bubblePadding:"]);

    const colorSchema: RuleConfigSchema = {
        options: [{ id: "bashBg", label: "bash 背景色" }],
        value: { kind: "color" },
        baseDefault: "",
        codeDefaults: ["bashBg:#000000"],
    };
    assert.deepEqual(parseRuleConfig([], colorSchema).values, { bashBg: "#000000" });
    assert.deepEqual(parseRuleConfig(["bashBg:"], colorSchema).values, { bashBg: "" }, "颜色留空 = 跟随主题");
    assert.deepEqual(parseRuleConfig(["bashBg:red"], colorSchema).values, { bashBg: "red" });

    const widthSchema: RuleConfigSchema = {
        options: [{ id: "inputWidth", label: "输入框宽度", unit: "%", min: 30, max: 100 }],
        value: { kind: "number", min: 0 },
        baseDefault: 0,
        codeDefaults: ["inputWidth:80"],
    };
    assert.equal(parseRuleConfig(["inputWidth:20"], widthSchema).values["inputWidth"], 80, "越界被丢弃回默认");
    assert.equal(parseRuleConfig(["inputWidth:50"], widthSchema).values["inputWidth"], 50);
});
