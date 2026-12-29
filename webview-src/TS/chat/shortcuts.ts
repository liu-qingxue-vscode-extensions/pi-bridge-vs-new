/**
 * shortcuts - chat 区快捷键（焦点在 chat 且不在输入框时生效）
 *
 * 规则纯函数 resolveChatShortcut 可单测；DOM 绑定只在 setupShortcuts 一次。
 *   s     打开会话面板
 *   ,     打开设置面板
 *   k     打开技能面板
 *   t     打开剧本面板
 *   n     展开/收起通知/状态下拉板
 *   + / - 调整主字号（pi-bridge.font.rules 的 main ±1）
 *   e     把输入框内容打开到可编辑虚拟文件
 *   Tab       下拉板展开时循环切换标签（通知 → 状态 → 进度；Shift 反向）
 */
import { post } from "../post.js";
import { ui } from "./state.js";
import { inputEl, btnSessions, btnSettings, btnSkills, btnTours } from "./dom.js";
import { setExpanded } from "./noticeboard.js";
import { getActiveNoticeTab, setNoticeTab } from "./noticeboard/panel.js";
import { cycleNoticeTab } from "./noticeboard/rules.js";
import { resolveChatShortcut } from "./shortcuts-rules.js";
import { buildInputPlaceholder } from "./input/rules.js";
import type { ChatShortcutConfig } from "../../../pub-type/backend-chat-msg/shortcuts.js";
import { DEFAULT_CHAT_SHORTCUTS, withShortcutHint } from "../../../src/bridge/shortcut-config.js";

let shortcutConfig: ChatShortcutConfig = { ...DEFAULT_CHAT_SHORTCUTS, freeButtons: {} };

/** 宿主推来/更新快捷键配置 */
export function getChatShortcutConfig(): ChatShortcutConfig {
    return shortcutConfig;
}

export function setChatShortcutConfig(next: ChatShortcutConfig): void {
    shortcutConfig = { ...next, freeButtons: { ...(next.freeButtons ?? {}) } };
    applyShortcutTooltips();
    window.dispatchEvent(new Event("pi-shortcuts-changed"));
}

/** 面板按钮悬停提示：名称 + 当前快捷键 */
function applyShortcutTooltips(): void {
    btnSessions.title = withShortcutHint("会话管理", shortcutConfig.sessions);
    btnSkills.title = withShortcutHint("打开技能面板(编辑器区)", shortcutConfig.skills);
    btnTours.title = withShortcutHint("剧本面板(查看/播放/删除当前项目的讲解剧本)", shortcutConfig.tours);
    btnSettings.title = withShortcutHint("设置(pi 的 settings.json)", shortcutConfig.settings);
    const placeholder = buildInputPlaceholder(shortcutConfig.editInput);
    if (inputEl.dataset.lockedPlaceholder) {
        inputEl.dataset.lockedPlaceholder = placeholder;
    } else if (!inputEl.classList.contains("prompt-locked")) {
        inputEl.placeholder = placeholder;
    }
}

function isEditableFocus(): boolean {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement)) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function setupShortcuts(): void {
    applyShortcutTooltips();
    document.addEventListener("keydown", (e) => {
        if (e.defaultPrevented || e.repeat) return;
        const action = resolveChatShortcut(
            {
                key: e.key,
                ctrlKey: e.ctrlKey,
                metaKey: e.metaKey,
                altKey: e.altKey,
                shiftKey: e.shiftKey,
                editable: isEditableFocus(),
                composing: e.isComposing,
                boardOpen: ui.panelExpanded,
            },
            shortcutConfig,
        );
        if (!action) return;
        if (action === "cycleBoardTab") {
            e.preventDefault();
            setNoticeTab(cycleNoticeTab(getActiveNoticeTab(), e.shiftKey ? -1 : 1));
            return;
        }
        e.preventDefault();
        if (typeof action === "object") {
            if (action.kind === "runFreeButton") post({ kind: "commandRun", id: action.id });
            return;
        }
        if (action === "openSessions") {
            post({ kind: "openSessions" });
        } else if (action === "openSettings") {
            post({ kind: "openSettings" });
        } else if (action === "openSkills") {
            post({ kind: "openSkills" });
        } else if (action === "openTours") {
            post({ kind: "openTours" });
        } else if (action === "toggleBoard") {
            if (ui.panelExpanded) setExpanded(false, true);
            else setExpanded(true);
        } else if (action === "fontIncrease") {
            post({ kind: "adjustMainFont", delta: 1 });
        } else if (action === "fontDecrease") {
            post({ kind: "adjustMainFont", delta: -1 });
        } else if (action === "editInput") {
            post({ kind: "editInput", text: inputEl.value });
        }
    });
}
