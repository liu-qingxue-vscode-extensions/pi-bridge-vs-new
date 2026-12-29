/** 思考块展开规则：历史收起、活跃展开、结束后按新气泡配置判定一次 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    canTranslateThinking,
    finishedThinkingOpen,
    initialThinkingOpen,
    isTranslateInProgress,
    splitThinkingLines,
} from "../../webview-src/TS/chat/thinking/rules.js";

test("活跃思考块创建时展开；历史/快照思考块一律收起（不看配置）", () => {
    assert.equal(initialThinkingOpen(true), true);
    assert.equal(initialThinkingOpen(false), false);
});

test("新思考块结束后按配置判定一次：默认配置是不收起", () => {
    assert.equal(finishedThinkingOpen(true), false);
    assert.equal(finishedThinkingOpen(false), true);
});

test("思考翻译只在开关开启、思考块已完整且展开时允许触发", () => {
    assert.equal(canTranslateThinking(true, true, true), true);
    assert.equal(canTranslateThinking(true, true, false), false);
    assert.equal(canTranslateThinking(true, false, true), false);
    assert.equal(canTranslateThinking(false, true, true), false);
});

test("思考原文按换行切分：流式中尾行不计完整，结束后全部计入", () => {
    assert.deepEqual(splitThinkingLines("", false), { lines: [], completeCount: 0 });
    assert.deepEqual(splitThinkingLines("第一行", false), { lines: ["第一行"], completeCount: 0 });
    assert.deepEqual(splitThinkingLines("第一行\n第二", false), {
        lines: ["第一行", "第二"],
        completeCount: 1,
    });
    assert.deepEqual(splitThinkingLines("第一行\n第二行", true), {
        lines: ["第一行", "第二行"],
        completeCount: 2,
    });
    assert.deepEqual(splitThinkingLines("a\nb\n", false), {
        lines: ["a", "b"],
        completeCount: 2,
    });
    assert.deepEqual(splitThinkingLines("a\n\nb", false), {
        lines: ["a", "", "b"],
        completeCount: 2,
    });
});

test("翻译进行中时再次触发应幂等忽略", () => {
    assert.equal(isTranslateInProgress({ pending: true, queued: false }), true);
    assert.equal(isTranslateInProgress({ pending: false, queued: true }), true);
    assert.equal(isTranslateInProgress({ pending: false, queued: false }), false);
});
