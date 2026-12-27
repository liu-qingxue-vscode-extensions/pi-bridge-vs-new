/**
 * 模型/思考选择器纯规则单测（价格格式、显示格式、弹层定位）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    computePopupPosition,
    formatModelLabel,
    formatPrice,
    formatThinkingLabel,
    priceForModel,
} from "../../webview-src/TS/chat/model-picker/rules.js";

test("formatPrice: 0/非法→0，小额 6 位、中小额 4 位、大额 2 位且去尾零", () => {
    assert.equal(formatPrice(0), "0");
    assert.equal(formatPrice(Number.NaN), "0");
    assert.equal(formatPrice(0.0001234), "0.000123");
    assert.equal(formatPrice(0.01234), "0.0123");
    assert.equal(formatPrice(1.2), "1.2");
    assert.equal(formatPrice(12.345), "12.35");
});

test("priceForModel: 优先 provider/model，再 model；空模型返回 null", () => {
    const prices = {
        "p/m": { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
        m: { input: 5, output: 6, cacheRead: 7, cacheWrite: 8 },
    };
    assert.equal(priceForModel("m", "p", prices)?.input, 1);
    assert.equal(priceForModel("m", "other", prices)?.input, 5);
    assert.equal(priceForModel("", "p", prices), null);
    assert.equal(priceForModel("x", "p", prices), null);
});

test("显示格式: 模型名 (供应商) / thinking 枚举不翻译", () => {
    assert.equal(formatModelLabel("m", "p"), "m (p)");
    assert.equal(formatModelLabel("m", ""), "m");
    assert.equal(formatModelLabel("", "p"), "");
    assert.equal(formatThinkingLabel("high"), "thinking: high");
    assert.equal(formatThinkingLabel(""), "");
});

test("computePopupPosition: 水平夹紧 + 向上弹，上方不足才向下翻", () => {
    const anchor = { left: 100, top: 400, bottom: 430 };
    const box = { width: 200, height: 100 };
    assert.deepEqual(computePopupPosition(anchor, box, 800, 600, 6), {
        left: 100, top: 294, flipped: false,
    });
    assert.deepEqual(computePopupPosition({ left: 700, top: 400, bottom: 430 }, box, 800, 600, 4), {
        left: 594, top: 296, flipped: false,
    });
    assert.deepEqual(computePopupPosition({ left: 0, top: 50, bottom: 80 }, box, 800, 600, 4), {
        left: 4, top: 84, flipped: true,
    });
});
