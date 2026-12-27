/**
 * 长快照渐进加载纯规则单测（分界线 / 分批计划 / 前插滚动锚定）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    findCompactedSplitIndex,
    nextScrollAfterPrepend,
    planSnapshotLoad,
} from "../../webview-src/TS/chat/snapshot-render/rules.js";

test("findCompactedSplitIndex: 找已压缩 → 未压缩的第一条分界", () => {
    assert.equal(findCompactedSplitIndex([{ compacted: true }, { compacted: true }]), -1);
    assert.equal(findCompactedSplitIndex([{}, {}]), -1);
    assert.equal(findCompactedSplitIndex([{ compacted: true }, {}, {}]), 1);
    assert.equal(findCompactedSplitIndex([{ compacted: true }, { compacted: false }, {}]), 1);
});

test("planSnapshotLoad: <=40 条同步；长快照先尾 16 条，再头部每批 40 条", () => {
    assert.deepEqual(planSnapshotLoad(40), { progressive: false, tailFrom: 0, headRanges: [] });
    const p = planSnapshotLoad(100);
    assert.equal(p.progressive, true);
    assert.equal(p.tailFrom, 84);
    assert.deepEqual(p.headRanges, [
        { from: 44, to: 84 },
        { from: 4, to: 44 },
        { from: 0, to: 4 },
    ]);
    const p41 = planSnapshotLoad(41);
    assert.equal(p41.tailFrom, 25);
    assert.deepEqual(p41.headRanges, [{ from: 0, to: 25 }]);
});

test("nextScrollAfterPrepend: 底部跟随钉底；上翻时保持视口内容不跳", () => {
    assert.equal(nextScrollAfterPrepend(true, 0, 1200, 1000, 300), 900);
    // 用户当前 scrollTop=200，前插后总高 +400 → scrollTop 变 600
    assert.equal(nextScrollAfterPrepend(false, 200, 1400, 1000, 300), 600);
});
