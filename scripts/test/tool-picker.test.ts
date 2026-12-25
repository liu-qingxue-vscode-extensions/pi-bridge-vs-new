import test from "node:test";
import assert from "node:assert/strict";
import {
    TOOL_PICKER_MARKER,
    TOOL_PICKER_TITLE,
    defaultToolNames,
    parseToolPicker,
    selectedToolNames,
} from "../../src/bridge/tool-picker.js";

const payload = {
    version: 1,
    multiSelect: true,
    title: "本次会话启用哪些工具",
    tools: [
        { name: "read", description: "读文件", enabled: true },
        { name: "bash", description: "执行命令", enabled: false },
        { name: "md_edit" },
    ],
};

test("tool-picker: 按 title 或 prefill 暗号识别并解析", () => {
    const prefill = `${TOOL_PICKER_MARKER}\n${JSON.stringify(payload)}`;
    const byTitle = parseToolPicker(TOOL_PICKER_TITLE, prefill);
    assert.ok(byTitle);
    assert.equal(byTitle.title, "本次会话启用哪些工具");
    assert.equal(byTitle.multiSelect, true);
    assert.deepEqual(byTitle.tools.map((t) => t.name), ["read", "bash", "md_edit"]);
    assert.equal(byTitle.tools[0].description, "读文件");
    assert.equal(byTitle.tools[1].enabled, false);

    const byMarker = parseToolPicker("some title", prefill);
    assert.ok(byMarker);
    assert.deepEqual(byMarker.tools.map((t) => t.name), ["read", "bash", "md_edit"]);
});

test("tool-picker: 普通 editor / 坏 JSON / 空工具退回普通编辑器", () => {
    assert.equal(parseToolPicker("普通编辑器", "hello"), undefined);
    assert.equal(parseToolPicker(TOOL_PICKER_TITLE, "@@pi-tool-picker@@\n{bad"), undefined);
    assert.equal(parseToolPicker(TOOL_PICKER_TITLE, `${TOOL_PICKER_MARKER}\n{"tools":[]}`), undefined);
    assert.equal(parseToolPicker(TOOL_PICKER_TITLE, "not json"), undefined);
});

test("tool-picker: 默认勾选与响应文本解析", () => {
    const picker = parseToolPicker(TOOL_PICKER_TITLE, `${TOOL_PICKER_MARKER}\n${JSON.stringify(payload)}`);
    assert.ok(picker);
    assert.deepEqual(defaultToolNames(picker), ["read", "md_edit"]);
    assert.deepEqual(selectedToolNames(picker, undefined), ["read", "md_edit"]);
    assert.deepEqual(selectedToolNames(picker, "bash\nmd_edit"), ["bash", "md_edit"]);
    assert.deepEqual(selectedToolNames(picker, ""), []);
});
