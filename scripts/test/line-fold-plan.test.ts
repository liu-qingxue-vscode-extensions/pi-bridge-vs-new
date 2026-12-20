/**
 * 折叠规则纯计算单元测试(头 N 行 + 尾 M 行展示, 中间隐藏)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    parseFoldRules,
    planLineFold,
    ruleOf,
} from "../../webview-src/TS/chat/line-fold-plan.js";

test("parseFoldRules: 解析规则 + 坏规则单独列出", () => {
    const { rules, bad } = parseFoldRules("bash:1:0, edit:all, *:2:1, 胡说八道, READ:3:2");
    assert.deepEqual(rules.bash, [1, 0]);
    assert.equal(rules.edit, "all");
    assert.deepEqual(rules["*"], [2, 1]);
    assert.deepEqual(rules.read, [3, 2]);
    assert.deepEqual(bad, ["胡说八道"]);
});

test("ruleOf: 精确匹配优先, 否则兜底 *", () => {
    const { rules } = parseFoldRules("bash:1:0,*:2:1");
    assert.deepEqual(ruleOf(rules, "bash"), [1, 0]);
    assert.deepEqual(ruleOf(rules, "BASH"), [1, 0]);
    assert.deepEqual(ruleOf(rules, "其他工具"), [2, 1]);
    assert.equal(ruleOf({}, "x"), null);
});

test("planLineFold: 头 head + 尾 tail 展示, 中间隐藏", () => {
    // bash:1:0 收起 → 只露第一行(如 python3 - <<'EOF'), 其余 14 行都藏
    assert.deepEqual(planLineFold([1, 0], 15, true), { head: 1, tail: 0, hidden: 14 });
    // bash:3:2 → 头3 + 尾2, 共展示 5 行
    assert.deepEqual(planLineFold([3, 2], 10, true), { head: 3, tail: 2, hidden: 5 });
    // 总行数不够时 tail 不越界(不重叠)
    assert.deepEqual(planLineFold([3, 2], 3, true), { head: 3, tail: 0, hidden: 0 });
    // 没配规则 → 全折
    assert.deepEqual(planLineFold(null, 8, true), { head: 0, tail: 0, hidden: 8 });
    // 展开 / all → 全显
    assert.deepEqual(planLineFold([3, 2], 10, false), { head: 10, tail: 0, hidden: 0 });
    assert.deepEqual(planLineFold("all", 10, true), { head: 10, tail: 0, hidden: 0 });
});
