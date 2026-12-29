/** 空会话页提示来源：设置描述摘要与快捷键排除 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { plainTipText, readEmptyPageTips } from "../../src/view/empty-tips.js";

test("设置描述转纯文本摘要：去 markdown 标记、取首段、限长", () => {
    assert.equal(plainTipText("宽度规则（字符串数组）：`对象:数字`。\n\n对象：\n- `bubbleWidth`"), "宽度规则（字符串数组）：对象:数字。");
    assert.equal(plainTipText("**粗体** 描述"), "粗体 描述");
    const long = plainTipText("a".repeat(300), 20);
    assert.equal(long.length, 20);
    assert.ok(long.endsWith("…"));
});

test("设置提示：包含配置描述，排除快捷键配置", () => {
    const tips = readEmptyPageTips(process.cwd());
    assert.ok(tips.length > 0);
    assert.ok(tips.some((t) => t.id === "pi-bridge.style.widthRules" && t.target === "pi-bridge.style.widthRules"));
    assert.ok(tips.some((t) => t.id === "pi:compaction.enabled" && t.target === "compaction.enabled"));
    assert.equal(tips.some((t) => t.id.startsWith("pi-bridge.shortcuts")), false);
    assert.equal(tips.some((t) => t.id.toLowerCase().includes("shortcut")), false);
    assert.equal(tips.some((t) => t.text.includes("`")), false);
});
