/**
 * cache miss 检测（复刻 pi TUI 算法）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CacheMissTracker,
    cacheMissNoticeText,
    formatCacheMissTokens,
} from "../../src/bridge/cache-miss.js";

function usage(input: number, cacheRead: number, cacheWrite: number, paidRate = 1e-5, readRate = 1e-6) {
    return {
        input,
        output: 10,
        cacheRead,
        cacheWrite,
        cost: {
            input: input * paidRate,
            cacheRead: cacheRead * readRate,
            cacheWrite: cacheWrite * paidRate,
            output: 0,
            total: 0,
        },
    };
}

test("formatCacheMissTokens: k/M 格式", () => {
    assert.equal(formatCacheMissTokens(500), "500");
    assert.equal(formatCacheMissTokens(2500), "2.5k");
    assert.equal(formatCacheMissTokens(24300), "24k");
    assert.equal(formatCacheMissTokens(1_500_000), "1.5M");
});

test("CacheMissTracker: 明显 miss 命中阈值；低噪声/首次不报", () => {
    const tracker = new CacheMissTracker();
    assert.equal(tracker.onAssistantMessage({
        provider: "p", model: "m", timestamp: 1000, usage: usage(300000, 0, 0),
    }), undefined);

    const miss = tracker.onAssistantMessage({
        provider: "p", model: "m", timestamp: 2000, usage: usage(300000, 1000, 0),
    });
    assert.ok(miss);
    assert.equal(miss?.missedTokens, 299000);
    assert.ok((miss?.missedCost ?? 0) > 0.1);
    const text = cacheMissNoticeText(miss!);
    assert.match(text ?? "", /^Cache miss: 299k tokens re-billed/);

    // 完全相同缓存命中 → 不再报
    const hit = tracker.onAssistantMessage({
        provider: "p", model: "m", timestamp: 20000, usage: usage(1000, 300000, 0),
    });
    assert.equal(hit, undefined);
});

test("CacheMissTracker: model switch / idle 标签；compaction/cache_warm 重置基线", () => {
    const tracker = new CacheMissTracker(() => 1); // catalog cacheRead $1/M -> 1e-6/token
    tracker.onAssistantMessage({ provider: "p", model: "old", timestamp: 0, usage: usage(100000, 1000, 0) });
    const switched = tracker.onAssistantMessage({
        provider: "p", model: "new", timestamp: 1000, usage: usage(100000, 0, 0),
    });
    assert.equal(switched?.modelChanged, true);
    assert.equal(cacheMissNoticeText(switched!), "Cache miss after model switch: 100k tokens re-billed (~¥0.90)");

    tracker.onEntry({ type: "compaction" });
    tracker.onAssistantMessage({ provider: "p", model: "new", timestamp: 2000, usage: usage(100000, 1000, 0) });
    const idle = tracker.onAssistantMessage({
        provider: "p", model: "new", timestamp: 2000 + 6 * 60 * 1000, usage: usage(100000, 0, 0),
    });
    assert.equal(cacheMissNoticeText(idle ?? { missedTokens: 0, missedCost: 0, idleMs: 0, modelChanged: false }), "Cache miss after 6m idle: 100k tokens re-billed (~¥0.90)");

    tracker.onEntry({
        type: "usage", kind: "cache_warm", provider: "p", model: "new", timestamp: "2026-01-01T00:00:00.000Z",
        usage: usage(120000, 0, 0),
    });
    const afterWarm = tracker.onAssistantMessage({
        provider: "p", model: "new", timestamp: Date.parse("2026-01-01T00:00:00.000Z") + 1000,
        usage: usage(10000, 200000, 0),
    });
    assert.ok((afterWarm?.missedTokens ?? 0) < 0 || afterWarm === undefined);
});

test("cacheMissNoticeText: 低于阈值返回 null", () => {
    assert.equal(cacheMissNoticeText({ missedTokens: 19000, missedCost: 0.05, idleMs: 0, modelChanged: false }), null);
    assert.ok(cacheMissNoticeText({ missedTokens: 21000, missedCost: 0, idleMs: 0, modelChanged: false }));
});
