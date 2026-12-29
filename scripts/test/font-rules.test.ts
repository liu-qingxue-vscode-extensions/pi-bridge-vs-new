/** 字号规则配置：默认层、覆盖、CSS 变量、快捷键改 main */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    DEFAULT_FONT_RULES,
    FONT_OBJECTS,
    FONT_RULE_CONFIG_KEY,
    fontCssVars,
    fontMainDelta,
    parseFontRules,
    setFontRuleValue,
} from "../../src/view/font-rules.js";

test("字号规则：对象有限且默认值收回代码层", () => {
    assert.equal(FONT_RULE_CONFIG_KEY, "pi-bridge.font.rules");
    assert.deepEqual(FONT_OBJECTS.map((o) => o.id), ["main", "input", "notice", "settings", "tool", "code"]);
    assert.deepEqual(DEFAULT_FONT_RULES, ["main:1", "input:2", "notice:-1", "settings:3", "tool:1", "code:3"]);
    const r = parseFontRules([]);
    assert.deepEqual(r.bad, []);
    assert.deepEqual(r.values, { main: 1, input: 2, notice: -1, settings: 3, tool: 1, code: 3 });
});

test("字号规则：用户只覆盖 main 时其它分项仍用代码默认", () => {
    const { values, bad } = parseFontRules(["main:3"]);
    assert.deepEqual(bad, []);
    assert.equal(values["main"], 3);
    assert.equal(values["input"], 2);
    assert.equal(values["code"], 3);
});

test("字号 CSS 变量：main 基于 VS Code 字号，其它基于主字号", () => {
    const r = fontCssVars([]);
    assert.deepEqual(r.bad, []);
    assert.equal(r.vars["--pi-font-base"], "calc(var(--vscode-font-size, 13px) + 1px)");
    assert.equal(r.vars["--pi-input-font-size"], "calc(var(--pi-font-base) + 2px)");
    assert.equal(r.vars["--pi-notice-font-size"], "calc(var(--pi-font-base) - 1px)");
    assert.equal(r.vars["--pi-settings-font"], "calc(var(--pi-font-base) + 3px)");
    assert.equal(r.vars["--pi-tool-font-size"], "calc(var(--pi-font-base) + 1px)");
    assert.equal(r.vars["--pi-md-code-font-size"], "calc(var(--pi-font-base) + 3px)");

    const custom = fontCssVars(["main:0", "code:0"]);
    assert.equal(custom.vars["--pi-font-base"], "var(--vscode-font-size, 13px)");
    assert.equal(custom.vars["--pi-md-code-font-size"], "var(--pi-font-base)");
});

test("字号规则：坏项进 bad；快捷键调整 main 保留其它规则", () => {
    const bad = parseFontRules(["main:abc", "nope:1", "main:99"]);
    assert.deepEqual(bad.bad, ["main:abc", "nope:1", "main:99"]);
    assert.equal(fontMainDelta([]), 1);
    assert.equal(fontMainDelta(["main:4"]), 4);

    const next = setFontRuleValue([], "main", 2);
    assert.deepEqual(next, ["main:2"]);
    assert.deepEqual(parseFontRules(next).values, { main: 2, input: 2, notice: -1, settings: 3, tool: 1, code: 3 });

    const keep = setFontRuleValue(["code:5"], "main", 2);
    assert.deepEqual(keep, ["main:2", "code:5"]);
});
