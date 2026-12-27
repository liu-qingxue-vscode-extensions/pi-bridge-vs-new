/**
 * 前端展示优化器：路径相对/绝对规则 + read 范围文案
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReadRange, optimizeDisplayPath } from "../../webview-src/TS/display-optimizer.js";

test("optimizeDisplayPath: cwd 下用相对路径，否则绝对路径", () => {
    const cwd = "/home/liuqingxue/Projects/demo";
    assert.equal(optimizeDisplayPath("/home/liuqingxue/Projects/demo/src/a.ts", cwd), "src/a.ts");
    assert.equal(optimizeDisplayPath(cwd, cwd), ".");
    assert.equal(optimizeDisplayPath("/home/liuqingxue/Projects/demo2/a.ts", cwd), "/home/liuqingxue/Projects/demo2/a.ts");
    assert.equal(optimizeDisplayPath("/etc/hosts", cwd), "/etc/hosts");
    assert.equal(optimizeDisplayPath("/home/liuqingxue/Projects/demo/", cwd + "/"), ".");
});

test("optimizeDisplayPath: 相对路径按 cwd 解析，cwd 未知时保留", () => {
    const cwd = "/home/liuqingxue/Projects/demo";
    assert.equal(optimizeDisplayPath("src/a.ts", cwd), "src/a.ts");
    assert.equal(optimizeDisplayPath("./src/../src/a.ts", cwd), "src/a.ts");
    assert.equal(optimizeDisplayPath("../other/a.ts", cwd), "/home/liuqingxue/Projects/other/a.ts");
    assert.equal(optimizeDisplayPath("src/a.ts", ""), "src/a.ts");
    assert.equal(optimizeDisplayPath("~/a.ts", cwd), "~/a.ts");
    assert.equal(optimizeDisplayPath("/abs/a.ts", ""), "/abs/a.ts");
});

test("formatReadRange: offset/limit → 第 N-M 行 / 第 N 行起 / 前 N 行", () => {
    assert.equal(formatReadRange({ offset: 64, limit: 18 }), "第 64-81 行");
    assert.equal(formatReadRange({ offset: 64, limit: 1 }), "第 64 行");
    assert.equal(formatReadRange({ offset: 64 }), "第 64 行起");
    assert.equal(formatReadRange({ limit: 18 }), "前 18 行");
    assert.equal(formatReadRange({ offset: "64", limit: "18" }), "第 64-81 行");
    assert.equal(formatReadRange({}), "");
    assert.equal(formatReadRange(null), "");
    assert.equal(formatReadRange({ offset: 0, limit: 5 }), "");
});
