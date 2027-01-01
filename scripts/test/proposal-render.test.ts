/**
 * 单提案渲染规则测试：新建/修改形态判定与参数转换
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    proposalModeFromArgs,
    toEditRendererArgs,
    toWriteRendererArgs,
} from "../../webview-src/TS/chat/tool/proposal-rules.js";

test("单提案参数判定：无定位参数=新建(write)，oldText 或行号=修改(edit)", () => {
    assert.equal(proposalModeFromArgs({ file: "a.ts", newText: "x", explanation: "why" }), "create");
    assert.equal(
        proposalModeFromArgs({ file: "a.ts", oldText: "x", newText: "y", explanation: "why" }),
        "edit",
    );
    assert.equal(
        proposalModeFromArgs({ file: "a.ts", startLine: 2, endLine: 3, newText: "y", explanation: "why" }),
        "edit",
    );
    assert.equal(proposalModeFromArgs({ file: "a.ts", oldText: "", newText: "y" }), "edit");
    assert.equal(proposalModeFromArgs({ file: "", newText: "x" }), null);
    assert.equal(proposalModeFromArgs({ file: "a.ts" }), null);
    assert.equal(proposalModeFromArgs(null), null);
});

test("单提案参数适配 write/edit 渲染器", () => {
    const createArgs = { file: "src/new.ts", newText: "hello\n", explanation: "why" };
    assert.deepEqual(toWriteRendererArgs(createArgs), { path: "src/new.ts", content: "hello\n" });
    assert.deepEqual(toEditRendererArgs(createArgs), { path: "src/new.ts" });
    assert.equal(toWriteRendererArgs({ file: "a.ts" }), null);
    assert.equal(toEditRendererArgs({ file: "" }), null);
});
