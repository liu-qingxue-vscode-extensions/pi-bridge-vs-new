/**
 * vscode-settings.ts - 把本扩展在 package.json 里注册的 VS Code 配置
 *   转成设置面板可复用的 FieldView 分组(读 package.json 元数据 + 读当前值)
 *
 * [为什么读 package.json]
 *   VS Code 配置元数据(类型/枚举/默认值/描述)的唯一真相就在 contributes.configuration
 *   手工再维护一份 schema 迟早漂移 ⇒ 现读现转
 *
 * [保存]
 *   key 以 pi-bridge. 开头 → 走 VS Code 配置(不是 pi 的 settings.json)
 *   用 getConfiguration("pi-bridge").update(path) 分段读写
 */
import * as vscode from "vscode";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FieldView, SettingGroup } from "../../../pub-type/backend-setting-msg.js";
import { codeDefaultFor, hasCodeDefault } from "../code-defaults.js";
import { ruleSchemaFor } from "../rule-configs.js";
import { ruleObjectDisplayLabel, ruleObjectDisplayTitle } from "../rule-config.js";
import {
    SHORTCUT_RULE_CONFIG_KEY,
    flattenConfiguredButtons,
} from "../../bridge/shortcut-config.js";

const SECTION = "pi-bridge";

interface RawProp {
    type?: string;
    enum?: unknown[];
    enumDescriptions?: string[];
    items?: { type?: string; enum?: unknown[] };
    default?: unknown;
    markdownDescription?: string;
    description?: string;
    minimum?: number;
    maximum?: number;
}

interface RawConfigGroup {
    title?: string;
    properties?: Record<string, RawProp>;
}

/** 拆分 "pi-bridge.xxx.yyy" → { section: "pi-bridge", path: "xxx.yyy" } */
export function splitVscodeKey(key: string): { section: string; path: string } | null {
    const prefix = `${SECTION}.`;
    if (!key.startsWith(prefix)) return null;
    const rest = key.slice(prefix.length);
    return rest ? { section: SECTION, path: rest } : null;
}

/** 读一个 pi-bridge.* 配置值(undefined 时用 fallback) */
export function readVscodeSetting(key: string, fallback: unknown): unknown {
    const sp = splitVscodeKey(key);
    if (!sp) return fallback;
    const v = vscode.workspace.getConfiguration(sp.section).get(sp.path);
    return v === undefined ? fallback : v;
}

/** 写一个 pi-bridge.* 配置到 VS Code 全局设置 */
export async function writeVscodeSetting(key: string, value: unknown): Promise<void> {
    const sp = splitVscodeKey(key);
    if (!sp) return;
    await vscode.workspace
        .getConfiguration(sp.section)
        .update(sp.path, value, vscode.ConfigurationTarget.Global);
}

function toFieldView(key: string, prop: RawProp): FieldView {
    const codeDefault = codeDefaultFor(key);
    const fallback = codeDefault !== undefined ? codeDefault : (prop.default ?? null);
    let value = readVscodeSetting(key, fallback);
    // VS Code 默认值为空数组时，设置面板按代码默认值展示
    if (hasCodeDefault(key) && Array.isArray(value) && value.length === 0) value = fallback;
    const desc = prop.markdownDescription ?? prop.description ?? null;
    const type = prop.type;

    // 通用规则配置：有限对象下拉 + 值，设置面板渲染成表格
    const shortcutButtons =
        key === SHORTCUT_RULE_CONFIG_KEY
            ? flattenConfiguredButtons(readVscodeSetting("pi-bridge.commands.buttons", []))
            : undefined;
    const ruleSchema = ruleSchemaFor(key, shortcutButtons);
    if (ruleSchema) {
        const rawRules = readVscodeSetting(key, ruleSchema.codeDefaults);
        const rules =
            Array.isArray(rawRules) && rawRules.length > 0
                ? rawRules.filter((x): x is string => typeof x === "string")
                : [...ruleSchema.codeDefaults];
        return {
            key,
            label: key.replace(/^pi-bridge\./, ""),
            desc,
            kind: "rules",
            options: ruleSchema.options.map((o) => {
                const title = ruleObjectDisplayTitle(o);
                return {
                    value: o.id,
                    label: ruleObjectDisplayLabel(o),
                    ...(title ? { title } : {}),
                    ...(o.unit ? { unit: o.unit } : {}),
                    ...(o.min !== undefined ? { min: o.min } : {}),
                    ...(o.max !== undefined ? { max: o.max } : {}),
                };
            }),
            min: ruleSchema.value.kind === "number" ? ruleSchema.value.min : null,
            max: ruleSchema.value.kind === "number" && ruleSchema.value.max !== undefined ? ruleSchema.value.max : null,
            needsRestart: false,
            ruleValueKind: ruleSchema.value.kind,
            value: rules,
            exists: true,
        };
    }

    if (type === "boolean") {
        return {
            key,
            label: key.replace(/^pi-bridge\./, ""),
            desc,
            kind: "boolean",
            options: null,
            min: null,
            max: null,
            needsRestart: false,
            ruleValueKind: null,
            value: value === true,
            exists: true,
        };
    }
    if (type === "number") {
        return {
            key,
            label: key.replace(/^pi-bridge\./, ""),
            desc,
            kind: "number",
            options: null,
            min: typeof prop.minimum === "number" ? prop.minimum : null,
            max: typeof prop.maximum === "number" ? prop.maximum : null,
            needsRestart: false,
            ruleValueKind: null,
            value: typeof value === "number" ? value : null,
            exists: true,
        };
    }
    if (type === "string" && Array.isArray(prop.enum)) {
        const options = prop.enum.map((v, i) => ({
            value: String(v),
            label: String(v),
            title: prop.enumDescriptions?.[i],
        }));
        return {
            key,
            label: key.replace(/^pi-bridge\./, ""),
            desc,
            kind: "select",
            options,
            min: null,
            max: null,
            needsRestart: false,
            ruleValueKind: null,
            value: value ?? "",
            exists: true,
        };
    }
    if (type === "array") {
        if (prop.items?.type === "string") {
            const itemEnum = Array.isArray(prop.items.enum)
                ? prop.items.enum.map((v) => ({ value: String(v), label: String(v) }))
                : null;
            return {
                key,
                label: key.replace(/^pi-bridge\./, ""),
                desc,
                kind: "list",
                options: itemEnum,
                min: null,
                max: null,
                needsRestart: false,
                ruleValueKind: null,
                value: Array.isArray(value) ? value : [],
                exists: true,
            };
        }
        // 对象数组(如 commands.buttons) → JSON 文本编辑
        return {
            key,
            label: key.replace(/^pi-bridge\./, ""),
            desc,
            kind: "json",
            options: null,
            min: null,
            max: null,
            needsRestart: false,
            ruleValueKind: null,
            value,
            exists: true,
        };
    }
    // string / 其它 → 单行文本
    return {
        key,
        label: key.replace(/^pi-bridge\./, ""),
        desc,
        kind: "text",
        options: null,
        min: null,
        max: null,
        needsRestart: false,
        ruleValueKind: null,
        value: value === null || value === undefined ? "" : String(value),
        exists: true,
    };
}

/** 读 package.json 的 contributes.configuration → 按分类生成 SettingGroup[] */
export function readVscodeConfigGroups(extensionPath: string): SettingGroup[] {
    let manifest: unknown;
    try {
        manifest = JSON.parse(readFileSync(join(extensionPath, "package.json"), "utf-8"));
    } catch {
        return [];
    }
    const contributes =
        manifest && typeof manifest === "object"
            ? (manifest as { contributes?: { configuration?: unknown } }).contributes
            : undefined;
    const raw = contributes?.configuration;
    if (!Array.isArray(raw)) return [];

    const groups: SettingGroup[] = [];
    const styleChildren: SettingGroup[] = [];
    const STYLE_GROUP_TITLES = new Set(["字号", "宽度", "高度", "间距", "内边距", "圆角", "颜色"]);
    // 下拉板在设置面板里统一收进父分类，子分类保持固定顺序
    const BOARD_CHILD_ORDER = ["轮次", "状态", "通知"] as const;
    const BOARD_GROUP_TITLES = new Set<string>(BOARD_CHILD_ORDER);
    const boardGroups = new Map<string, SettingGroup>();
    let boardParent: SettingGroup | null = null;
    // VS Code 原生只能看到合并后的「其他」；设置面板把它再拆回三个小分类。
    const OTHER_SUBGROUPS: ReadonlyArray<{ title: string; keys: readonly string[] }> = [
        {
            title: "Token 总结",
            keys: ["pi-bridge.style.showTokenSummary", "pi-bridge.style.tokenSummaryShareWarnPct"],
        },
        { title: "交互面板", keys: ["pi-bridge.interaction.closeDelay"] },
        { title: "代码提案", keys: ["pi-bridge.proposal.requestOnDecision"] },
    ];
    let otherParent: SettingGroup | null = null;
    let translationGroup: SettingGroup | null = null;
    for (const g of raw as RawConfigGroup[]) {
        if (!g || typeof g !== "object" || !g.properties) continue;
        const items: FieldView[] = [];
        for (const [key, prop] of Object.entries(g.properties)) {
            if (!prop || typeof prop !== "object") continue;
            items.push(toFieldView(key, prop));
        }
        if (!items.length) continue;
        const title = (g.title ?? "其他").replace(/^pi-bridge:\s*/, "");
        if (title === "翻译") {
            translationGroup = { title, items };
            continue;
        }
        if (title === "其他") {
            const byKey = new Map(items.map((it) => [it.key, it]));
            const used = new Set<string>();
            const children: SettingGroup[] = [];
            for (const def of OTHER_SUBGROUPS) {
                const childItems: FieldView[] = [];
                for (const key of def.keys) {
                    const it = byKey.get(key);
                    if (!it) continue;
                    childItems.push(it);
                    used.add(key);
                }
                if (childItems.length) children.push({ title: def.title, items: childItems });
            }
            const rest = items.filter((it) => !used.has(it.key));
            otherParent = { title, items: rest, children };
            groups.push(otherParent);
            continue;
        }
        const group: SettingGroup = { title, items };
        if (STYLE_GROUP_TITLES.has(title)) styleChildren.push(group);
        else if (BOARD_GROUP_TITLES.has(title)) {
            boardGroups.set(title, group);
            // 父分类插在第一个子分类原本的位置（保持自然顺序，不沉到底部）
            if (!boardParent) {
                boardParent = { title: "下拉板", items: [], children: [] };
                groups.push(boardParent);
            }
        } else groups.push(group);
    }
    // 原生 VS Code 不支持嵌套；设置面板里把相关分类收进父分类
    const boardChildren = BOARD_CHILD_ORDER.map((t) => boardGroups.get(t)).filter(
        (g): g is SettingGroup => g !== undefined,
    );
    if (boardParent) boardParent.children = boardChildren;
    if (translationGroup) {
        if (otherParent) {
            otherParent.children = [...(otherParent.children ?? []), translationGroup];
        } else {
            groups.push(translationGroup);
        }
    }
    if (styleChildren.length > 0) {
        groups.push({ title: "样式", items: [], children: styleChildren });
    }
    return groups;
}
