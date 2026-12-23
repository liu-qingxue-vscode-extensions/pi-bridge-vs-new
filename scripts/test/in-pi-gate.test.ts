import test from "node:test";
import assert from "node:assert/strict";
import { resolveInPiGate, IN_PI_INJECT_SETTING } from "../../src/pi/in-pi-gate.js";

test("in-pi gate: 默认配置关闭，关闭时不注入", () => {
    assert.equal(IN_PI_INJECT_SETTING, "pi-bridge.launch.injectInPi");
    assert.deepEqual(resolveInPiGate("/ext/in-pi.mjs", false, () => true), {
        path: null,
        reason: "disabled",
    });
});

test("in-pi gate: 开启且产物存在才注入", () => {
    assert.deepEqual(resolveInPiGate("/ext/in-pi.mjs", true, () => true), {
        path: "/ext/in-pi.mjs",
        reason: "injected",
    });
});

test("in-pi gate: 开启但没有路径/文件缺失不注入", () => {
    assert.deepEqual(resolveInPiGate(null, true, () => true), {
        path: null,
        reason: "no-extension",
    });
    assert.deepEqual(resolveInPiGate("/ext/missing.mjs", true, () => false), {
        path: null,
        reason: "missing-file",
    });
});
