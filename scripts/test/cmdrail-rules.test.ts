/**
 * 自由按钮容器纯规则单测：固定原 cmdrail.ts 的注释约定
 * （显示名/图标兜底/文字首字/弹层定位/拖拽落点）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    computePopoverPlacement,
    displayName,
    findSlot,
    iconSource,
    isCodicon,
    isImageSrc,
    resolveDropTarget,
    textFallback,
} from "../../webview-src/TS/chat/cmdrail/rules.js";

test("isCodicon / isImageSrc: 图标源类型判定", () => {
    assert.equal(isCodicon("add"), true);
    assert.equal(isCodicon("gear-star"), true);
    assert.equal(isCodicon("+"), false);
    assert.equal(isCodicon("Add"), false);
    assert.equal(isImageSrc("vscode-webview://abc"), true);
    assert.equal(isImageSrc("https://x/y.png"), true);
    assert.equal(isImageSrc("data:image/png;base64,xx"), true);
    assert.equal(isImageSrc(" icons/a.svg"), false);
});

test("displayName: label 优先，其次去斜杠命令，最后 (未命名)", () => {
    assert.equal(displayName({ label: "  目录  ", command: "mode" }), "目录");
    assert.equal(displayName({ label: "  ", command: "mode" }), "mode");
    assert.equal(displayName({ label: "", command: "" }), "(未命名)");
});

test("iconSource: iconData 优先于图片源主路径", () => {
    assert.equal(iconSource({ icon: "https://a/b.png", iconData: "data:image/png;base64,x" }), "data:image/png;base64,x");
    assert.equal(iconSource({ icon: "https://a/b.png" }), "https://a/b.png");
    assert.equal(iconSource({ icon: "gear" }), "");
    assert.equal(iconSource({ icon: "😀" }), "");
});

test("textFallback: 中文只取首字；英文/符号全量并按长度缩字号", () => {
    assert.deepEqual(textFallback("目录"), { text: "目", size: null });
    assert.deepEqual(textFallback("a-w"), { text: "a-w", size: "sm" });
    assert.deepEqual(textFallback("ab"), { text: "ab", size: null });
    assert.deepEqual(textFallback("modex"), { text: "modex", size: "tiny" });
    assert.deepEqual(textFallback("苹-红"), { text: "苹", size: null });
});

test("computePopoverPlacement: 右侧放不下翻左边并 flip，垂直居中且夹在视口内", () => {
    const anchor = { left: 700, right: 740, top: 400, height: 40 };
    const box = { width: 200, height: 100 };
    const right = computePopoverPlacement(anchor, box, 1000, 800);
    assert.equal(right.flip, false);
    assert.equal(right.left, 740);
    assert.equal(right.top, 370);

    const flip = computePopoverPlacement({ left: 700, right: 740, top: 400, height: 40 }, box, 900, 800);
    assert.equal(flip.flip, true);
    assert.equal(flip.left, 500);

    const clampTop = computePopoverPlacement({ left: 10, right: 50, top: 5, height: 20 }, box, 1000, 800);
    assert.equal(clampTop.top, 4);
    const clampBottom = computePopoverPlacement({ left: 10, right: 50, top: 790, height: 20 }, box, 1000, 800);
    assert.equal(clampBottom.top, 696);
});

test("findSlot / resolveDropTarget: 中点分割 + 末尾插在最后之后", () => {
    const others = [{ mid: 10 }, { mid: 30 }, { mid: 50 }];
    assert.equal(findSlot(others, 5), 0);
    assert.equal(findSlot(others, 25), 1);
    assert.equal(findSlot(others, 60), 3);

    assert.deepEqual(resolveDropTarget(["a", "b", "c"], 0), { targetId: "a", before: true });
    assert.deepEqual(resolveDropTarget(["a", "b", "c"], 2), { targetId: "c", before: true });
    assert.deepEqual(resolveDropTarget(["a", "b", "c"], 3), { targetId: "c", before: false });
    assert.deepEqual(resolveDropTarget(["a", "b", "c"], -1), { targetId: "c", before: false });
    assert.deepEqual(resolveDropTarget([], 0), { targetId: null, before: false });
});
