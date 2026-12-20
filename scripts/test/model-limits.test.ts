/**
 * 电池分母(model-limits)单元测试
 *   读 models.json + models-store.json 建 模型 → contextWindow 映射
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getModelContextWindows, getModelContextWindowsObject } from "../../src/pi/model-limits.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-model-limits-"));
const oldEnv = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = tmpDir;

test("没有模型文件 → 空表(前端电池显示 ?)", () => {
    assert.deepEqual(getModelContextWindowsObject(), {});
});

test("读两个文件: 纯 id 与 provider/id 都登记, 非法条目跳过, store 覆盖同 id", () => {
    fs.writeFileSync(
        path.join(tmpDir, "models.json"),
        JSON.stringify({
            providers: {
                p1: {
                    models: [
                        { id: "m1", contextWindow: 1000 },
                        { id: "bad" }, // 没 contextWindow
                        { id: "neg", contextWindow: -5 },
                        { contextWindow: 500 }, // 没 id
                    ],
                },
            },
        }),
        "utf8",
    );
    fs.writeFileSync(
        path.join(tmpDir, "models-store.json"),
        JSON.stringify({
            s1: { models: [{ id: "s-only", contextWindow: 4096 }, { id: "m1", contextWindow: 2000 }] },
            garbage: "not-an-object",
        }),
        "utf8",
    );

    const map = getModelContextWindows();
    assert.equal(map.get("p1/m1"), 1000);
    assert.equal(map.get("s1/m1"), 2000);
    assert.equal(map.get("s-only"), 4096);
    assert.equal(map.get("s1/s-only"), 4096);
    assert.equal(map.get("m1"), 2000, "同纯 id 后读覆盖");
    assert.equal(map.has("bad"), false);
    assert.equal(map.has("neg"), false);

    const obj = getModelContextWindowsObject();
    assert.equal(obj["s-only"], 4096);
});

test("文件坏了(非 JSON)→ 不抛错, 返回空表", () => {
    fs.writeFileSync(path.join(tmpDir, "models.json"), "{ not json", "utf8");
    fs.writeFileSync(path.join(tmpDir, "models-store.json"), "{ not json", "utf8");
    assert.deepEqual(getModelContextWindowsObject(), {});
});

test.after(() => {
    if (oldEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
