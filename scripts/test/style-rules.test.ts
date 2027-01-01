/** 视觉规则：6 套 schema 默认值、CSS 变量映射、坏项收集 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    COLOR_RULE_CONFIG_KEY,
    HEIGHT_RULE_CONFIG_KEY,
    PADDING_RULE_CONFIG_KEY,
    RADIUS_RULE_CONFIG_KEY,
    SPACING_RULE_CONFIG_KEY,
    WIDTH_RULE_CONFIG_KEY,
    styleRuleVars,
} from "../../src/view/style-rules.js";
import { readStyleVars } from "../../src/view/style-config.js";
import { resetConfig, setConfig } from "./vscode-stub.js";

test("视觉规则默认值：空配置回退代码默认层，CSS 变量与旧行为一致", () => {
    const r = styleRuleVars(() => []);
    assert.deepEqual(r.bad, []);
    assert.equal(r.vars["--pi-bubble-width"], "88%");
    assert.equal(r.vars["--pi-input-width"], "80%");
    assert.equal(r.vars["--pi-cmd-rail-w"], "42px");
    assert.equal(r.vars["--pi-session-title-width"], "160px");
    assert.equal(r.vars["--pi-status-item-w"], "201px");
    assert.equal(r.vars["--pi-app-toolbar-height"], "36px");
    assert.equal(r.vars["--pi-topbar-height"], "26px");
    assert.equal(r.vars["--pi-notice-panel-height"], "40vh");
    assert.equal(r.vars["--pi-left-gap"], "3%");
    assert.equal(r.vars["--pi-right-gap"], "3%");
    assert.equal(r.vars["--pi-input-bottom-gap"], "50px");
    assert.equal(r.vars["--pi-cmd-gap"], "5px");
    assert.equal(r.vars["--pi-input-radius"], "14px");
    assert.equal(r.vars["--pi-bubble-radius"], "6px");
    assert.equal(r.vars["--pi-bubble-padding"], "8px 12px");
    assert.equal(r.vars["--pi-input-padding"], "12px 14px 10px");
    assert.equal(r.vars["--pi-notice-item-padding"], "6px 8px 6px 10px");
    assert.equal(r.vars["--pi-bash-bg"], "#000000");
    assert.equal(r.vars["--pi-bg-user"], undefined, "颜色留空不注入，交给 CSS 跟随主题");
    assert.equal(r.vars["--pi-bg-thinking"], undefined);
    assert.equal(r.vars["--pi-border-bubble"], undefined);
});

test("视觉规则：用户配置按对象覆盖，颜色留空可覆盖默认值为跟随主题", () => {
    const map: Record<string, unknown> = {
        [WIDTH_RULE_CONFIG_KEY]: ["inputWidth:60", "sessionTitleWidth:120"],
        [HEIGHT_RULE_CONFIG_KEY]: ["noticePanelHeight:55"],
        [SPACING_RULE_CONFIG_KEY]: ["rightGap:8"],
        [RADIUS_RULE_CONFIG_KEY]: ["bubbleRadius:10"],
        [PADDING_RULE_CONFIG_KEY]: ["bubblePadding:4px 6px"],
        [COLOR_RULE_CONFIG_KEY]: ["bgUser:#123456", "bashBg:"],
    };
    const r = styleRuleVars((key) => map[key] ?? []);
    assert.deepEqual(r.bad, []);
    assert.equal(r.vars["--pi-input-width"], "60%");
    assert.equal(r.vars["--pi-session-title-width"], "120px");
    assert.equal(r.vars["--pi-bubble-width"], "88%", "未覆盖对象走代码默认");
    assert.equal(r.vars["--pi-notice-panel-height"], "55vh");
    assert.equal(r.vars["--pi-right-gap"], "8%");
    assert.equal(r.vars["--pi-bubble-radius"], "10px");
    assert.equal(r.vars["--pi-bubble-padding"], "4px 6px");
    assert.equal(r.vars["--pi-bg-user"], "#123456");
    assert.equal(r.vars["--pi-bash-bg"], undefined, "bashBg 显式清空 = 跟随主题");
});

test("视觉规则：坏项进 bad 且不破坏其它对象", () => {
    const map: Record<string, unknown> = {
        [WIDTH_RULE_CONFIG_KEY]: ["inputWidth:20", "bubbleWidth:70"],
        [COLOR_RULE_CONFIG_KEY]: ["bgUser:"],
    };
    const r = styleRuleVars((key) => map[key] ?? []);
    assert.equal(r.bad.length, 1);
    assert.equal(r.bad[0].label, "宽度规则");
    assert.equal(r.bad[0].rule, "inputWidth:20");
    assert.equal(r.vars["--pi-input-width"], "80%");
    assert.equal(r.vars["--pi-bubble-width"], "70%");
    assert.equal(r.vars["--pi-bg-user"], undefined);
});

test("readStyleVars 真实读取 pi-bridge.style.widthRules 用户配置（修复分段 key 漏读）", () => {
    resetConfig();
    setConfig("pi-bridge.style", "widthRules", ["status.itemWidth:100", "inputWidth:60"]);
    try {
        const vars = readStyleVars();
        assert.equal(vars["--pi-status-item-w"], "100px");
        assert.equal(vars["--pi-input-width"], "60%");
        assert.equal(vars["--pi-bubble-width"], "88%", "未覆盖项走代码默认");
    } finally {
        resetConfig();
    }
});
