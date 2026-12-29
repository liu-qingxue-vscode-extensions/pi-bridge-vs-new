/** 代码侧配置默认值映射 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { codeDefaultFor, hasCodeDefault } from "../../src/view/code-defaults.js";
import { DEFAULT_GAP_RULES, parseGapRules } from "../../src/view/gap-rules.js";
import { DEFAULT_FONT_RULES, FONT_RULE_CONFIG_KEY } from "../../src/view/font-rules.js";
import { DEFAULT_SHORTCUT_RULES, SHORTCUT_RULE_CONFIG_KEY } from "../../src/bridge/shortcut-config.js";

test("气泡间距规则：代码默认值独立于 VS Code 设置默认值", () => {
    assert.equal(hasCodeDefault("pi-bridge.style.gapRules"), true);
    assert.deepEqual(codeDefaultFor("pi-bridge.style.gapRules"), [...DEFAULT_GAP_RULES]);
    // 返回副本，不会污染常量
    const copy = codeDefaultFor("pi-bridge.style.gapRules") as string[];
    copy.push("*:99");
    assert.deepEqual(codeDefaultFor("pi-bridge.style.gapRules"), [...DEFAULT_GAP_RULES]);
});

test("空配置回退代码默认间距规则", () => {
    const r = parseGapRules([]);
    assert.equal(r.vars["--pi-gap-turn"], "10px");
    assert.equal(r.vars["--pi-gap-user-any"], "12px");
    assert.equal(r.vars["--pi-gap-text-tool"], "6px");
});

test("字号规则：代码默认值注册表 + 空配置回退", () => {
    assert.equal(hasCodeDefault(FONT_RULE_CONFIG_KEY), true);
    assert.deepEqual(codeDefaultFor(FONT_RULE_CONFIG_KEY), [...DEFAULT_FONT_RULES]);
});

test("快捷键规则：代码默认值注册表 + 空配置回退", () => {
    assert.equal(hasCodeDefault(SHORTCUT_RULE_CONFIG_KEY), true);
    assert.deepEqual(codeDefaultFor(SHORTCUT_RULE_CONFIG_KEY), [...DEFAULT_SHORTCUT_RULES]);
});
