/** in-pi 工具元数据：锁弹窗与工具注册共用的工具描述 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { IN_PI_TOOL_METAS, inPiToolInfos } from "../../src/in-pi/tool-meta.js";

test("in-pi 工具元数据：包含所有注入工具且描述来自工具注册同一份", () => {
    const names = IN_PI_TOOL_METAS.map((t) => t.name);
    assert.deepEqual(names, [
        "vs_propose_single",
        "vs_pause",
        "vs_proposal_start",
        "vs_proposal_wrap",
        "vs_proposal_end",
        "vs_tour_list",
        "vs_tour_create",
        "vs_tour_edit",
        "vs_tour_delete",
    ]);
    for (const t of IN_PI_TOOL_METAS) {
        assert.ok(t.label.length > 0);
        assert.ok(t.description.length > 0);
    }
    const infos = inPiToolInfos();
    assert.equal(infos.length, IN_PI_TOOL_METAS.length);
    assert.equal(infos[0].description, IN_PI_TOOL_METAS[0].description);
});
