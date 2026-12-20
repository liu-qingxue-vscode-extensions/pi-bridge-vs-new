/**
 * panel-switch 单元测试 —— 编辑器区面板互斥 + toggle
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPanelSwitch, type PanelHandle } from "../../src/view/panel-switch.js";

function fakePanel(name: string, events: string[]): PanelHandle & { visible: boolean } {
    return {
        visible: false,
        isVisible() {
            return this.visible;
        },
        show() {
            this.visible = true;
            events.push(`show:${name}`);
        },
        hide() {
            this.visible = false;
            events.push(`hide:${name}`);
        },
    };
}

test("打开设置面板 → 先关掉会话面板再显示自己", () => {
    const sw = createPanelSwitch();
    const events: string[] = [];
    const session = fakePanel("session", events);
    const settings = fakePanel("settings", events);
    sw.register("session", session);
    sw.register("settings", settings);

    session.show();
    events.length = 0;

    sw.show("settings");
    assert.deepEqual(events, ["hide:session", "show:settings"]);
    assert.equal(session.visible, false);
    assert.equal(settings.visible, true);
});

test("toggle=true 且目标正显示 → 收起它, 不碰别的面板", () => {
    const sw = createPanelSwitch();
    const events: string[] = [];
    const session = fakePanel("session", events);
    const settings = fakePanel("settings", events);
    sw.register("session", session);
    sw.register("settings", settings);

    sw.show("settings");
    events.length = 0;
    sw.show("settings", true);
    assert.deepEqual(events, ["hide:settings"]);
    assert.equal(settings.visible, false);
});

test("toggle=true 但目标被盖住(存在不可见)→ 露出来而不是关掉", () => {
    const sw = createPanelSwitch();
    const events: string[] = [];
    const session = fakePanel("session", events);
    const settings = fakePanel("settings", events);
    sw.register("session", session);
    sw.register("settings", settings);

    // settings 存在但不可见(session 在前面)
    sw.show("session");
    events.length = 0;
    sw.show("settings", true);
    assert.deepEqual(events, ["hide:session", "show:settings"]);
    assert.equal(settings.visible, true);
});

test("面板还没注册 → 只警告不抛错", () => {
    const sw = createPanelSwitch();
    assert.doesNotThrow(() => sw.show("skills"));
});
