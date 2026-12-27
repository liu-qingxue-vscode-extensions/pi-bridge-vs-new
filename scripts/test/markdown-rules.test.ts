/**
 * Markdown 流式切块纯规则单测：固定原 markdown.ts 的注释约定
 * （行尾空串不是空行 / 围栏代码块内不切 / 脚注定义整段渲染）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    hasFootnoteDefinition,
    splitBlocks,
} from "../../webview-src/TS/chat/markdown/rules.js";

test("splitBlocks: 行尾换行不产生假空行，空行才切块", () => {
    assert.deepEqual(splitBlocks("a\n"), { closed: [], tail: "a" });
    assert.deepEqual(splitBlocks("a\n\nb"), { closed: ["a"], tail: "b" });
    assert.deepEqual(splitBlocks("a\n\nb\n"), { closed: ["a"], tail: "b" });
    assert.deepEqual(splitBlocks("a\n\nb"), { closed: ["a"], tail: "b" });
});

test("splitBlocks: ``` / ~~~ 围栏内的空行不切块", () => {
    const raw = "a\n\n```ts\nconst x = 1;\n\nconst y = 2;\n```\n\nb\n";
    const { closed, tail } = splitBlocks(raw);
    assert.deepEqual(closed, ["a", "```ts\nconst x = 1;\n\nconst y = 2;\n```"]);
    assert.equal(tail, "b");

    const tilde = splitBlocks("~~~\na\n\nb\n~~~\n\nc");
    assert.deepEqual(tilde.closed, ["~~~\na\n\nb\n~~~"]);
    assert.equal(tilde.tail, "c");
});

test("splitBlocks: 多行列表尾块在后续空行前保持在同一块", () => {
    const raw = "- item1\n- item2\n";
    assert.deepEqual(splitBlocks(raw), { closed: [], tail: "- item1\n- item2" });
});

test("hasFootnoteDefinition: 只有 [^x]: 定义才算脚注模式，引用符号不算", () => {
    assert.equal(hasFootnoteDefinition("文字[^1]\n\n[^1]: 定义"), true);
    assert.equal(hasFootnoteDefinition("[^1]: 定义"), true);
    assert.equal(hasFootnoteDefinition("只有引用[^1]没有定义"), false);
    assert.equal(hasFootnoteDefinition("普通文本"), false);
});
