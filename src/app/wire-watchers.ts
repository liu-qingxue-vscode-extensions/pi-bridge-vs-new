/**
 * app/wire-watchers - VS Code 配置变化与 in-pi 开关监听
 */
import * as vscode from "vscode";
import type { Chat } from "../view/chat/index.js";
import type { SettingsPanel } from "../view/settings/index.js";
import type { SkillsPanel } from "../view/skills/index.js";
import type { SkillsActions } from "../view/skills/actions.js";
import type { SessionController } from "../view/session/controller.js";
import type { CommandController } from "../view/command/controller.js";
import { IN_PI_INJECT_SETTING, isInPiInjectionEnabled } from "../pi/in-pi-gate.js";
import { vsSettings } from "../vs-settings.js";
import { readChatShortcutConfig } from "../bridge/shortcut-config.js";
import { inPiToolInfos } from "../in-pi/tool-meta.js";

export interface WatcherWiringDeps {
    chat: Chat;
    settingsPanel: SettingsPanel;
    skillsPanel: SkillsPanel;
    skillsActions: SkillsActions;
    sessions: SessionController;
    commands: CommandController;
}

export function wireWatchers(deps: WatcherWiringDeps): vscode.Disposable[] {
    const { chat, settingsPanel, skillsPanel, skillsActions, sessions, commands } = deps;
    return [
        // in-pi 总开关变化 → 立刻同步锁按钮显示/隐藏
        {
            dispose: vsSettings.onSC(IN_PI_INJECT_SETTING, () => {
                chat.post("inPiGate", { enabled: isInPiInjectionEnabled(), tools: inPiToolInfos() });
            }),
        },
        // 配置变了 → 技能面板重扫 / 设置面板刷新 CSS 变量 / 历史模式 / 自由按钮
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("pi-bridge.skills") && skillsPanel.isOpen()) {
                void skillsActions.refresh();
            }
            if (
                (e.affectsConfiguration("pi-bridge.style") ||
                    e.affectsConfiguration("pi-bridge.font") ||
                    e.affectsConfiguration("pi-bridge.status") ||
                    e.affectsConfiguration("pi-bridge.progressBoard") ||
                    e.affectsConfiguration("pi-bridge.translate")) &&
                settingsPanel.isOpen()
            ) {
                settingsPanel.refreshStyle();
            }
            if (e.affectsConfiguration("pi-bridge.sessions.showFullHistory")) {
                void sessions.reloadRenderedHistory();
            }
            if (e.affectsConfiguration("pi-bridge.commands.buttons")) {
                commands.push();
                // 自由按钮变化 → 动态快捷键对象集合也变化，重推快捷键配置
                const cfg = readChatShortcutConfig((key) => vsSettings.get(key));
                chat.post("chatShortcuts", cfg);
                if (settingsPanel.isOpen()) {
                    settingsPanel.post("panelShortcut", { key: cfg.settings });
                }
            }
            if (e.affectsConfiguration("pi-bridge.shortcuts")) {
                const cfg = readChatShortcutConfig((key) => vsSettings.get(key));
                chat.post("chatShortcuts", cfg);
                if (settingsPanel.isOpen()) {
                    settingsPanel.post("panelShortcut", { key: cfg.settings });
                }
            }
        }),
    ];
}
