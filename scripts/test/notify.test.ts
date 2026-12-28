/**
 * AI 完成提醒单元测试(off / vscode / system + 平台命令)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    interactionNotice,
    normalizeNotifyChannel,
    notifyAgentDone,
    systemNotifyCommand,
} from "../../src/pi/notify.js";

test("normalizeNotifyChannel: 合法值保留, 非法回落 off", () => {
    assert.equal(normalizeNotifyChannel("off"), "off");
    assert.equal(normalizeNotifyChannel("vscode"), "vscode");
    assert.equal(normalizeNotifyChannel("system"), "system");
    assert.equal(normalizeNotifyChannel(undefined), "off");
    assert.equal(normalizeNotifyChannel("bogus"), "off");
});

test("systemNotifyCommand: linux 用 notify-send / macOS 用 osascript / win 返回 null", () => {
    const linux = systemNotifyCommand("linux", "标题", "内容");
    assert.equal(linux?.cmd, "notify-send");
    assert.deepEqual(linux?.args.slice(-2), ["标题", "内容"]);

    const mac = systemNotifyCommand("darwin", "标题", "内容");
    assert.equal(mac?.cmd, "osascript");
    assert.ok(mac?.args[1].includes("display notification"));

    assert.equal(systemNotifyCommand("win32", "a", "b"), null);
});

test("notifyAgentDone: off 不发; vscode 走 VS Code 通知; system 走系统命令", () => {
    const calls: string[] = [];
    const showVscode = (t: string, b: string): void => {
        calls.push(`vscode:${t}:${b}`);
    };
    notifyAgentDone("off", "t", "b", { showVscode });
    assert.equal(calls.length, 0);

    notifyAgentDone("vscode", "t", "b", { showVscode });
    assert.deepEqual(calls, ["vscode:t:b"]);

    calls.length = 0;
    let spawnCalled: { cmd?: string; args?: string[] } = {};
    notifyAgentDone("system", "t", "b", {
        showVscode,
        platform: "linux",
        spawnFn: ((cmd: string, args: string[]) => {
            spawnCalled = { cmd, args };
            return { once() {}, unref() {} } as never;
        }) as never,
    });
    assert.equal(spawnCalled.cmd, "notify-send");
    assert.deepEqual(spawnCalled.args?.slice(-2), ["t", "b"]);
    assert.equal(calls.length, 0, "系统通知成功路径不该再弹 VS Code 通知");
});

test("notifyAgentDone: 平台不支持 / spawn 失败 → 回落 VS Code 通知", () => {
    const calls: string[] = [];
    const showVscode = (t: string, b: string): void => {
        calls.push(`vscode:${t}:${b}`);
    };
    notifyAgentDone("system", "t", "b", { showVscode, platform: "win32" });
    assert.deepEqual(calls, ["vscode:t:b"]);

    calls.length = 0;
    notifyAgentDone("system", "t", "b", {
        showVscode,
        platform: "linux",
        spawnFn: (() => {
            return {
                once(ev: string, cb: (err: Error) => void) {
                    if (ev === "error") cb(new Error("ENOENT"));
                },
                unref() {},
            } as never;
        }) as never,
    });
    assert.deepEqual(calls, ["vscode:t:b"], "ENOENT → 回落通知");
});

test("interactionNotice: 标题带交互类型，正文含交互 title 与可选 message", () => {
    assert.deepEqual(interactionNotice("select", "是否允许执行该命令？"), {
        title: "pi 请求交互（选择）",
        body: "是否允许执行该命令？",
    });
    assert.deepEqual(interactionNotice("confirm", "确认操作", "是否允许写入文件？"), {
        title: "pi 请求交互（确认）",
        body: "确认操作 · 是否允许写入文件？",
    });
    assert.deepEqual(interactionNotice("input", ""), {
        title: "pi 请求交互（输入）",
        body: "(无标题)",
    });
});
