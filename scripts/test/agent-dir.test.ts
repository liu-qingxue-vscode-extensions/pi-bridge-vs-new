/**
 * piAgentDir 配置接线测试
 *   currentAgentDir(): 用户设置 > env PI_CODING_AGENT_DIR > 默认目录
 *   所有消费方(settings/auth/model-limits)都跟着走
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentAgentDir } from "../../src/pi/paths.js";
import { settingsPath } from "../../src/pi/settings.js";
import { authPath } from "../../src/pi/auth.js";
import { getModelContextWindowsObject } from "../../src/pi/model-limits.js";
import { vsSettings } from "../../src/vs-settings.js";
import { resetConfig, setConfig } from "./vscode-stub.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-agent-dir-"));
const envDir = path.join(tmp, "env-agent");
const overrideDir = path.join(tmp, "override-agent");
fs.mkdirSync(envDir, { recursive: true });
fs.mkdirSync(overrideDir, { recursive: true });
fs.writeFileSync(
    path.join(envDir, "models.json"),
    JSON.stringify({ providers: { p: { models: [{ id: "from-env", contextWindow: 100 }] } } }),
);
fs.writeFileSync(
    path.join(overrideDir, "models.json"),
    JSON.stringify({ providers: { p: { models: [{ id: "from-override", contextWindow: 200 }] } } }),
);

const oldEnv = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = envDir;

test("未设置 piAgentDir → 回退环境变量 PI_CODING_AGENT_DIR", () => {
    resetConfig();
    vsSettings.refresh();
    assert.equal(currentAgentDir(), envDir);
    assert.equal(settingsPath(), path.join(envDir, "settings.json"));
    assert.equal(authPath(), path.join(envDir, "auth.json"));
    assert.equal(getModelContextWindowsObject()["from-env"], 100);
});

test("设置了 piAgentDir → 所有路径与模型目录都走它", () => {
    setConfig("pi-bridge", "piAgentDir", overrideDir);
    vsSettings.refresh();
    assert.equal(currentAgentDir(), overrideDir);
    assert.equal(settingsPath(), path.join(overrideDir, "settings.json"));
    assert.equal(authPath(), path.join(overrideDir, "auth.json"));
    const w = getModelContextWindowsObject();
    assert.equal(w["from-override"], 200);
    assert.equal(w["from-env"], undefined, "不该再去读 env 目录");
});

test("piAgentDir 支持 ~ 开头", () => {
    setConfig("pi-bridge", "piAgentDir", "~");
    vsSettings.refresh();
    assert.equal(currentAgentDir(), os.homedir());
});

test.after(() => {
    resetConfig();
    if (oldEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldEnv;
    fs.rmSync(tmp, { recursive: true, force: true });
});
