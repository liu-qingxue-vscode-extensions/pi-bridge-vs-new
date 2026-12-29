/**
 * empty-page - 空会话页：固定快捷键映射表 + 从设置描述轮换的提示
 *
 * 消息区为空（新建会话 / pi 未启动）时显示；快捷键表可点击打开设置并定位到对应规则项。
 */
import {
    messagesEl,
    emptyPage,
    emptyShortcutList,
    emptyShortcutMore,
    emptyTipCard,
    emptyTipTitle,
    emptyTipText,
} from "./dom.js";
import { post } from "../post.js";
import { getChatShortcutConfig } from "./shortcuts.js";
import { getRailCommands } from "./cmdrail.js";
import {
    SHORTCUT_OBJECTS,
    flattenConfiguredButtons,
    freeButtonShortcutId,
} from "../../../src/bridge/shortcut-config.js";
import { buildShortcutTable, filterRotatingTips, nextTipIndex } from "./empty-page/rules.js";
import type { EmptyShortcutEntry } from "./empty-page/rules.js";

interface EmptyPageTip {
    id: string;
    title: string;
    text: string;
    target: string;
}

const ROTATE_MS = 5000;
let tips: EmptyPageTip[] = [];
let tipIndex = 0;
let tipTimer = 0;

function openSettingAt(key: string, objectId?: string): void {
    post({
        kind: "openSettingsAt",
        key,
        ...(objectId ? { objectId } : {}),
    });
}

function openShortcutSetting(objectId?: string): void {
    openSettingAt("pi-bridge.shortcuts.rules", objectId);
}

function renderShortcuts(): void {
    const cfg = getChatShortcutConfig();
    const configMap = new Map<string, string>();
    for (const [k, v] of Object.entries(cfg)) {
        if (k !== "freeButtons" && typeof v === "string") configMap.set(k, v);
    }
    const entries: EmptyShortcutEntry[] = SHORTCUT_OBJECTS.map((o) => ({
        id: o.id,
        label: o.label,
        description: o.description ?? "",
        key: configMap.get(o.id) ?? "",
    }));
    for (const b of flattenConfiguredButtons(getRailCommands())) {
        entries.push({
            id: freeButtonShortcutId(b.id),
            label: b.label,
            description: b.hint || (b.command ? `自由按钮：/${b.command}` : "自由按钮"),
            key: cfg.freeButtons[b.id] ?? "",
        });
    }
    const table = buildShortcutTable(entries);
    emptyShortcutList.textContent = "";
    for (const row of table.rows) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "empty-shortcut-row";
        btn.title = row.description
            ? `${row.description}（点击打开设置定位）`
            : "点击打开设置定位";
        const label = document.createElement("span");
        label.className = "empty-shortcut-label";
        label.textContent = row.label;
        const key = document.createElement("kbd");
        key.className = "empty-shortcut-key";
        key.textContent = row.key || "未设置";
        btn.append(label, key);
        btn.addEventListener("click", () => openShortcutSetting(row.id));
        emptyShortcutList.appendChild(btn);
    }
    emptyShortcutMore.hidden = table.hiddenCount === 0;
    if (table.hiddenCount > 0) {
        emptyShortcutMore.textContent = `还有 ${table.hiddenCount} 项…`;
        emptyShortcutMore.onclick = () => openShortcutSetting();
    }
}

function normalizeTips(raw: unknown): EmptyPageTip[] {
    if (!Array.isArray(raw)) return [];
    const out: EmptyPageTip[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const rec = item as { id?: unknown; title?: unknown; text?: unknown; target?: unknown };
        if (
            typeof rec.id !== "string" ||
            typeof rec.title !== "string" ||
            typeof rec.text !== "string" ||
            typeof rec.target !== "string"
        ) {
            continue;
        }
        if (!rec.id || !rec.text || !rec.target) continue;
        out.push({ id: rec.id, title: rec.title, text: rec.text, target: rec.target });
    }
    return out;
}

function openCurrentTip(): void {
    const tip = tips[tipIndex];
    if (tip) openSettingAt(tip.target);
}

function renderTip(): void {
    const tip = tips[tipIndex];
    emptyTipTitle.textContent = tip ? tip.title : "";
    emptyTipText.textContent = tip ? tip.text : "暂无设置提示";
    emptyTipCard.dataset.clickable = tip ? "true" : "false";
}

function stopTipTimer(): void {
    if (tipTimer) {
        window.clearInterval(tipTimer);
        tipTimer = 0;
    }
}

export function setEmptyPageTips(raw: unknown): void {
    const shortcutIds = SHORTCUT_OBJECTS.map((o) => o.id);
    tips = filterRotatingTips(normalizeTips(raw), shortcutIds);
    tipIndex = 0;
    renderTip();
    stopTipTimer();
    if (tips.length > 1) {
        tipTimer = window.setInterval(() => {
            tipIndex = nextTipIndex(tipIndex, tips.length);
            renderTip();
        }, ROTATE_MS);
    }
}

function syncEmptyVisibility(): void {
    const empty = messagesEl.children.length === 0;
    emptyPage.hidden = !empty;
}

/** 绑定空会话页（入口调用一次） */
export function setupEmptyPage(): void {
    syncEmptyVisibility();
    const observer = new MutationObserver(syncEmptyVisibility);
    observer.observe(messagesEl, { childList: true });
    window.addEventListener("pi-shortcuts-changed", renderShortcuts);
    window.addEventListener("pi-rail-commands-changed", renderShortcuts);
    emptyTipCard.addEventListener("click", openCurrentTip);
    emptyTipCard.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        openCurrentTip();
    });
    renderShortcuts();
    renderTip();
}
