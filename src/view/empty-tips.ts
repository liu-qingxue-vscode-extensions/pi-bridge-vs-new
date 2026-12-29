/**
 * empty-tips - 空会话页轮换提示：从设置描述里生成（排除快捷键配置，避免和固定快捷键表重复）
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SETTINGS_GROUPS } from "../pi/settings-schema.js";

export interface EmptyPageTip {
    id: string;
    title: string;
    text: string;
    /** 设置面板里的定位 key（openSettingsAt 用） */
    target: string;
}

/** Markdown 描述 → 纯文本摘要（取首段、去标记、限长） */
export function plainTipText(markdown: string, max = 240): string {
    const first = markdown
        .split(/\n\s*\n/)
        .map((s) => s.trim())
        .find((s) => s.length > 0) ?? "";
    const plain = first
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/^[-*]\s+/gm, "")
        .replace(/\s+/g, " ")
        .trim();
    if (plain.length <= max) return plain;
    return `${plain.slice(0, Math.max(0, max - 1))}…`;
}

interface RawConfigProp {
    markdownDescription?: unknown;
    description?: unknown;
}
interface RawConfigGroup {
    title?: unknown;
    properties?: Record<string, RawConfigProp>;
}

/** 读取 package.json 的 VS Code 配置 + pi settings 描述 → 轮换提示列表 */
export function readEmptyPageTips(extensionPath: string): EmptyPageTip[] {
    const tips: EmptyPageTip[] = [];
    try {
        const manifest: unknown = JSON.parse(readFileSync(join(extensionPath, "package.json"), "utf-8"));
        const contributes =
            manifest && typeof manifest === "object"
                ? (manifest as { contributes?: { configuration?: unknown } }).contributes
                : undefined;
        const raw = contributes?.configuration;
        if (Array.isArray(raw)) {
            for (const g of raw as RawConfigGroup[]) {
                if (!g || typeof g !== "object" || !g.properties) continue;
                const groupTitle = typeof g.title === "string" ? g.title : "";
                if (groupTitle === "快捷键" || groupTitle.includes("快捷键")) continue;
                for (const [key, prop] of Object.entries(g.properties)) {
                    if (!prop || typeof prop !== "object") continue;
                    if (key.startsWith("pi-bridge.shortcuts") || key.toLowerCase().includes("shortcut")) continue;
                    const md =
                        typeof prop.markdownDescription === "string"
                            ? prop.markdownDescription
                            : typeof prop.description === "string"
                                ? prop.description
                                : "";
                    const text = plainTipText(md);
                    if (!text) continue;
                    tips.push({ id: key, title: key.replace(/^pi-bridge\./, ""), text, target: key });
                }
            }
        }
    } catch {
        // package.json 读取失败：继续用 pi 设置提示兜底
    }
    for (const g of SETTINGS_GROUPS) {
        for (const f of g.items) {
            if (!f.desc) continue;
            const text = plainTipText(f.desc);
            if (!text) continue;
            tips.push({ id: `pi:${f.key}`, title: f.label, text, target: f.key });
        }
    }
    return tips;
}
