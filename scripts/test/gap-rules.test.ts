/**
 * 气泡间距规则解析测试(gap-rules.ts)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGapRules } from "../../src/view/gap-rules.js";

const DEFAULT_RULES = [
    "*:10",
    "user>*:12",
    "text>tool:6",
    "text>thinking:4",
    "thinking>text:4",
    "thinking>tool:4",
    "tool>text:4",
    "tool>thinking:4",
];

test("默认规则: 产出与旧 8 个 gap 配置一致的组合值", () => {
    const { vars, bad } = parseGapRules(DEFAULT_RULES);
    assert.deepEqual(bad, []);
    assert.equal(vars["--pi-gap-turn"], "10px");
    assert.equal(vars["--pi-gap-user-any"], "12px");
    // 用户后接任意
    assert.equal(vars["--pi-gap-user-text"], "12px");
    assert.equal(vars["--pi-gap-user-tool"], "12px");
    assert.equal(vars["--pi-gap-user-compaction"], "12px");
    // 特例
    assert.equal(vars["--pi-gap-text-tool"], "6px");
    assert.equal(vars["--pi-gap-text-thinking"], "4px");
    assert.equal(vars["--pi-gap-thinking-text"], "4px");
    assert.equal(vars["--pi-gap-thinking-tool"], "4px");
    assert.equal(vars["--pi-gap-tool-text"], "4px");
    assert.equal(vars["--pi-gap-tool-thinking"], "4px");
    // 其余落默认
    assert.equal(vars["--pi-gap-text-text"], "10px");
    assert.equal(vars["--pi-gap-tool-tool"], "10px");
    assert.equal(vars["--pi-gap-compaction-text"], "10px");
    assert.equal(vars["--pi-gap-custom-text"], "10px");
    assert.equal(vars["--pi-gap-user-custom"], "12px");
    // 36 个组合都在(6 种气泡类型: user/text/thinking/tool/compaction/custom)
    const pairs = Object.keys(vars).filter((k) =>
        /^--pi-gap-(user|text|thinking|tool|compaction|custom)-(user|text|thinking|tool|compaction|custom)$/.test(k),
    );
    assert.equal(pairs.length, 36);
});

test("优先级: 精确 > A>* > *>B > *>*; 后者覆盖前者", () => {
    const { vars, bad } = parseGapRules([
        "*:8",
        "user>*:14",
        "*>tool:3",
        "*>thinking:2",
        "text>tool:5",
        "text>tool:7", // 后一条覆盖前一条
    ]);
    assert.deepEqual(bad, []);
    assert.equal(vars["--pi-gap-turn"], "8px");
    assert.equal(vars["--pi-gap-text-tool"], "7px", "精确覆盖 *>B 与 *>*");
    assert.equal(vars["--pi-gap-text-thinking"], "2px", "*>B 生效");
    assert.equal(vars["--pi-gap-user-thinking"], "14px", "A>* 优先于 *>B");
    assert.equal(vars["--pi-gap-user-tool"], "14px");
    assert.equal(vars["--pi-gap-tool-tool"], "3px", "*>B 优先于 *>*");
    assert.equal(vars["--pi-gap-compaction-text"], "8px");
    assert.equal(vars["--pi-gap-user-any"], "14px");
});

test("坏规则忽略并返回原文; 非数组/空 → 回退代码默认规则", () => {
    const r = parseGapRules(["*:abc", "foo>bar:4", "text>tool:-1", "text>tool:4", "  "]);
    assert.deepEqual(r.bad, ["*:abc", "foo>bar:4", "text>tool:-1"]);
    assert.equal(r.vars["--pi-gap-text-tool"], "4px");

    for (const empty of [parseGapRules(null), parseGapRules([])]) {
        assert.deepEqual(empty.bad, []);
        assert.equal(empty.vars["--pi-gap-turn"], "10px");
        assert.equal(empty.vars["--pi-gap-user-any"], "12px");
        assert.equal(empty.vars["--pi-gap-text-tool"], "6px");
        assert.equal(empty.vars["--pi-gap-text-thinking"], "4px");
    }
});

test("支持 *>B / A>* 小写归一", () => {
    const r = parseGapRules(["USER>*:11", "*>TOOL:2"]);
    assert.deepEqual(r.bad, []);
    assert.equal(r.vars["--pi-gap-user-text"], "11px");
    assert.equal(r.vars["--pi-gap-text-tool"], "2px");
    assert.equal(r.vars["--pi-gap-user-tool"], "11px", "A>* 优先于 *>B");
});

test("分层优先级：用户配置层只覆盖自己涉及的对象，未覆盖仍走代码默认层", () => {
    const r = parseGapRules(["text>tool:20"]);
    assert.deepEqual(r.bad, []);
    assert.equal(r.vars["--pi-gap-text-tool"], "20px", "用户精确覆盖");
    assert.equal(r.vars["--pi-gap-user-text"], "12px", "代码默认 user>* 仍生效");
    assert.equal(r.vars["--pi-gap-text-thinking"], "4px", "代码默认 text>thinking 仍生效");
    assert.equal(r.vars["--pi-gap-tool-tool"], "10px", "代码默认 *:10 仍生效");

    const wildcard = parseGapRules(["*:8"]);
    assert.equal(wildcard.vars["--pi-gap-turn"], "8px");
    assert.equal(wildcard.vars["--pi-gap-text-tool"], "8px", "用户配置层 * 覆盖代码默认层");
    assert.equal(wildcard.vars["--pi-gap-user-any"], "8px");
});
