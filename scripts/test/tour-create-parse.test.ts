/**
 * vs_tour_create 渲染纯解析：结果两句拆分 + 卡片数据来源
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    isTourListEmpty,
    parseTourCreateData,
    splitTourCreateResult,
    tourActionCardState,
    tourDeleteName,
} from "../../webview-src/TS/chat/tool/tour-create-parse.js";

test("splitTourCreateResult: 第一行元信息不展示，其余作为末句提示", () => {
    const raw = '已创建剧本 「T」 2 帧 · id=t1 · 更新 x。\n已请求 VS Code 播放该剧本。\n';
    const r = splitTourCreateResult(raw);
    assert.match(r.metadata, /^已创建剧本/);
    assert.equal(r.hint, '已请求 VS Code 播放该剧本。');
    assert.deepEqual(splitTourCreateResult("只有一行"), { metadata: "只有一行", hint: "" });
    assert.equal(splitTourCreateResult("元信息需要给用户看时调用 x").hint, "需要给用户看时调用 x");
});

test("parseTourCreateData: 优先 details.steps；旧历史只有 summary 用 args.steps 兜底", () => {
    const args = {
        title: "T",
        steps: [
            { file: "a.ts", line: 1, note: "很长的\n讲解文字 ".repeat(20) },
            { file: "b.ts", line: 2, endLine: 3, note: "第二帧" },
        ],
    };
    const old = parseTourCreateData(args, { id: "t1", title: "T", createdAt: "2026-01-01T00:00:00.000Z", stepCount: 2, brokenCount: 0 });
    assert.ok(old);
    assert.equal(old?.steps.length, 2);
    assert.equal(old?.steps[0].notePreview.endsWith("…"), true);
    assert.equal(old?.steps[0].notePreview.length, 61);
    assert.equal(old?.steps[1].endLine, 3);

    const outline = parseTourCreateData(args, {
        id: "t1",
        title: "T",
        stepCount: 1,
        brokenCount: 1,
        steps: [{ index: 1, file: "c.ts", line: 4, notePreview: "来自 outline", broken: true, brokenReason: "改过" }],
    });
    assert.equal(outline?.steps.length, 1);
    assert.equal(outline?.steps[0].notePreview, "来自 outline");
    assert.equal(outline?.steps[0].broken, true);
    assert.equal(parseTourCreateData({}, {}), null);
});

test("tourActionCardState: 未找到置灰提示；删除成功置灰；取消/播放成功不改", () => {
    assert.deepEqual(tourActionCardState({ action: "play", ok: false, missing: true }), {
        disable: true,
        status: "未找到剧本",
        tone: "error",
    });
    assert.deepEqual(tourActionCardState({ action: "delete", ok: true }), {
        disable: true,
        status: "已删除",
        tone: "muted",
    });
    assert.equal(tourActionCardState({ action: "delete", ok: false, cancelled: true }), null);
    assert.equal(tourActionCardState({ action: "play", ok: true }), null);
    assert.deepEqual(tourActionCardState({ action: "play", ok: false, error: "播放失败" }), {
        disable: false,
        status: "播放失败",
        tone: "error",
    });
});

test("tourDeleteName / isTourListEmpty: 删除名字与空列表判据", () => {
    assert.equal(tourDeleteName({ tour: " 我的剧本 " }, ""), "我的剧本");
    assert.equal(tourDeleteName({}, "已删除剧本「旧剧本」(id=t1, 2 帧)。"), "旧剧本");
    assert.equal(tourDeleteName({}, "无关文本"), "");
    assert.equal(isTourListEmpty("还没有任何剧本。\n"), true);
    assert.equal(isTourListEmpty("共 2 个剧本:\n- ..."), false);
});
