/**
 * style-rules - 视觉配置的规则化 schema 与 CSS 变量生成（纯函数）
 *
 * 按属性族拆成 6 套独立规则配置（width/height/spacing/radius/padding/color），
 * 不跨语义合并；值仍走通用规则层：用户配置 > 代码默认 > 内置兜底。
 */
import type { RuleConfigSchema, RuleObjectOption, RuleValue } from "./rule-config.js";
import { parseRuleConfig } from "./rule-config.js";

export const WIDTH_RULE_CONFIG_KEY = "pi-bridge.style.widthRules";
export const HEIGHT_RULE_CONFIG_KEY = "pi-bridge.style.heightRules";
export const SPACING_RULE_CONFIG_KEY = "pi-bridge.style.spacingRules";
export const RADIUS_RULE_CONFIG_KEY = "pi-bridge.style.radiusRules";
export const PADDING_RULE_CONFIG_KEY = "pi-bridge.style.paddingRules";
export const COLOR_RULE_CONFIG_KEY = "pi-bridge.style.colorRules";

export const WIDTH_OBJECTS: readonly RuleObjectOption[] = [
    { id: "bubbleWidth", label: "气泡宽度", description: "气泡区宽度（相对对话区的百分比）", unit: "%" },
    { id: "inputWidth", label: "输入框宽度", description: "输入框宽度（相对输入区的百分比）", unit: "%", min: 30, max: 100 },
    { id: "cmdRailWidth", label: "自由按钮容器宽度", description: "左侧自由按钮容器宽度（px）", unit: "px" },
    { id: "sessionTitleWidth", label: "会话标题宽度", description: "按钮行中间会话名区域宽度（px）", unit: "px" },
    { id: "status.itemWidth", label: "状态栏单项宽度", description: "输入区状态栏单个项目固定宽度（px）", unit: "px", min: 40, max: 400 },
];

export const DEFAULT_WIDTH_RULES = [
    "bubbleWidth:88",
    "inputWidth:80",
    "cmdRailWidth:42",
    "sessionTitleWidth:160",
    "status.itemWidth:201",
] as const;

export const WIDTH_RULE_SCHEMA: RuleConfigSchema = {
    options: WIDTH_OBJECTS,
    value: { kind: "number", min: 0, step: 1 },
    baseDefault: 0,
    codeDefaults: DEFAULT_WIDTH_RULES,
};

export const HEIGHT_OBJECTS: readonly RuleObjectOption[] = [
    { id: "appToolbarHeight", label: "按钮行高度", description: "按钮行高度（px）", unit: "px" },
    { id: "topBarHeight", label: "顶部状态栏高度", description: "顶部状态栏高度（px）", unit: "px" },
    { id: "noticePanelHeight", label: "通知面板高度", description: "通知面板展开后的高度（视口百分比）", unit: "vh" },
];

export const DEFAULT_HEIGHT_RULES = [
    "appToolbarHeight:36",
    "topBarHeight:26",
    "noticePanelHeight:40",
] as const;

export const HEIGHT_RULE_SCHEMA: RuleConfigSchema = {
    options: HEIGHT_OBJECTS,
    value: { kind: "number", min: 0, step: 1 },
    baseDefault: 0,
    codeDefaults: DEFAULT_HEIGHT_RULES,
};

export const SPACING_OBJECTS: readonly RuleObjectOption[] = [
    { id: "leftGap", label: "AI 气泡左边距", description: "AI 气泡左边距（相对对话区百分比）", unit: "%" },
    { id: "rightGap", label: "用户气泡右边距", description: "用户气泡右边距（相对对话区百分比）", unit: "%" },
    { id: "inputBottomGap", label: "输入框底部距离", description: "输入框距视图底部的距离（px）", unit: "px" },
    { id: "cmdRailGap", label: "自由按钮间距", description: "自由按钮之间的间距（px）", unit: "px" },
];

export const DEFAULT_SPACING_RULES = [
    "leftGap:3",
    "rightGap:3",
    "inputBottomGap:50",
    "cmdRailGap:5",
] as const;

export const SPACING_RULE_SCHEMA: RuleConfigSchema = {
    options: SPACING_OBJECTS,
    value: { kind: "number", min: 0, step: 1 },
    baseDefault: 0,
    codeDefaults: DEFAULT_SPACING_RULES,
};

export const RADIUS_OBJECTS: readonly RuleObjectOption[] = [
    { id: "inputRadius", label: "输入框圆角", description: "输入框圆角（px）", unit: "px" },
    { id: "bubbleRadius", label: "气泡圆角", description: "气泡圆角（px）", unit: "px" },
];

export const DEFAULT_RADIUS_RULES = [
    "inputRadius:14",
    "bubbleRadius:6",
] as const;

export const RADIUS_RULE_SCHEMA: RuleConfigSchema = {
    options: RADIUS_OBJECTS,
    value: { kind: "number", min: 0, step: 1 },
    baseDefault: 0,
    codeDefaults: DEFAULT_RADIUS_RULES,
};

export const PADDING_OBJECTS: readonly RuleObjectOption[] = [
    { id: "bubblePadding", label: "气泡内边距", description: "气泡内边距（CSS padding 简写）" },
    { id: "inputPadding", label: "输入框内边距", description: "输入框内边距（CSS padding 简写）" },
    { id: "noticeItemPadding", label: "通知条目内边距", description: "通知条目内边距（CSS padding 简写）" },
];

export const DEFAULT_PADDING_RULES = [
    "bubblePadding:8px 12px",
    "inputPadding:12px 14px 10px",
    "noticeItemPadding:6px 8px 6px 10px",
] as const;

export const PADDING_RULE_SCHEMA: RuleConfigSchema = {
    options: PADDING_OBJECTS,
    value: { kind: "css" },
    baseDefault: "",
    codeDefaults: DEFAULT_PADDING_RULES,
};

export const COLOR_OBJECTS: readonly RuleObjectOption[] = [
    { id: "bgUser", label: "用户气泡背景色", description: "用户气泡背景色；留空跟随主题" },
    { id: "bgThinking", label: "思考气泡背景色", description: "思考气泡背景色；留空跟随主题" },
    { id: "bgText", label: "正文气泡背景色", description: "正文气泡背景色；留空跟随主题" },
    { id: "bashBg", label: "bash 终端背景色", description: "bash 工具块终端背景色；留空跟随主题" },
    { id: "compactedBg", label: "已压缩区段背景色", description: "完整历史模式下已压缩区段背景色；留空用内置紫色" },
    { id: "compactedSplitBg", label: "压缩分界条背景色", description: "已压缩/未压缩分界条背景色；留空用内置紫色" },
    { id: "borderUser", label: "用户气泡边框色", description: "用户气泡边框颜色；留空跟随主题" },
    { id: "borderBubble", label: "普通气泡边框色", description: "普通/正文气泡边框颜色；留空跟随主题" },
    { id: "borderTool", label: "工具气泡边框色", description: "工具气泡边框颜色；留空跟随主题" },
];

export const DEFAULT_COLOR_RULES = [
    "bgUser:",
    "bgThinking:",
    "bgText:",
    "bashBg:#000000",
    "compactedBg:",
    "compactedSplitBg:",
    "borderUser:",
    "borderBubble:",
    "borderTool:",
] as const;

export const COLOR_RULE_SCHEMA: RuleConfigSchema = {
    options: COLOR_OBJECTS,
    value: { kind: "color" },
    baseDefault: "",
    codeDefaults: DEFAULT_COLOR_RULES,
};

export interface StyleRuleVars {
    vars: Record<string, string>;
    bad: Array<{ label: string; rule: string }>;
}

function numberText(values: Record<string, RuleValue>, id: string): string | null {
    const v = values[id];
    return typeof v === "number" && Number.isFinite(v) ? String(v) : null;
}

function textValue(values: Record<string, RuleValue>, id: string): string {
    const v = values[id];
    return typeof v === "string" ? v.trim() : "";
}

/** 读取 6 套视觉规则 → CSS 变量（颜色留空不注入，交给 CSS 回退主题） */
export function styleRuleVars(get: (key: string) => unknown): StyleRuleVars {
    const vars: Record<string, string> = {};
    const bad: Array<{ label: string; rule: string }> = [];
    const parse = (key: string, schema: RuleConfigSchema, label: string): Record<string, RuleValue> => {
        const parsed = parseRuleConfig(get(key), schema);
        for (const rule of parsed.bad) bad.push({ label, rule });
        return parsed.values;
    };

    const width = parse(WIDTH_RULE_CONFIG_KEY, WIDTH_RULE_SCHEMA, "宽度规则");
    const w = (id: string, unit: string, cssVar: string): void => {
        const n = numberText(width, id);
        if (n !== null) vars[cssVar] = `${n}${unit}`;
    };
    w("bubbleWidth", "%", "--pi-bubble-width");
    w("inputWidth", "%", "--pi-input-width");
    w("cmdRailWidth", "px", "--pi-cmd-rail-w");
    w("sessionTitleWidth", "px", "--pi-session-title-width");
    w("status.itemWidth", "px", "--pi-status-item-w");

    const height = parse(HEIGHT_RULE_CONFIG_KEY, HEIGHT_RULE_SCHEMA, "高度规则");
    const h = (id: string, unit: string, cssVar: string): void => {
        const n = numberText(height, id);
        if (n !== null) vars[cssVar] = `${n}${unit}`;
    };
    h("appToolbarHeight", "px", "--pi-app-toolbar-height");
    h("topBarHeight", "px", "--pi-topbar-height");
    h("noticePanelHeight", "vh", "--pi-notice-panel-height");

    const spacing = parse(SPACING_RULE_CONFIG_KEY, SPACING_RULE_SCHEMA, "间距规则");
    const sp = (id: string, unit: string, cssVar: string): void => {
        const n = numberText(spacing, id);
        if (n !== null) vars[cssVar] = `${n}${unit}`;
    };
    sp("leftGap", "%", "--pi-left-gap");
    sp("rightGap", "%", "--pi-right-gap");
    sp("inputBottomGap", "px", "--pi-input-bottom-gap");
    sp("cmdRailGap", "px", "--pi-cmd-gap");

    const radius = parse(RADIUS_RULE_CONFIG_KEY, RADIUS_RULE_SCHEMA, "圆角规则");
    const r = (id: string, cssVar: string): void => {
        const n = numberText(radius, id);
        if (n !== null) vars[cssVar] = `${n}px`;
    };
    r("inputRadius", "--pi-input-radius");
    r("bubbleRadius", "--pi-bubble-radius");

    const padding = parse(PADDING_RULE_CONFIG_KEY, PADDING_RULE_SCHEMA, "内边距规则");
    const p = (id: string, cssVar: string): void => {
        const t = textValue(padding, id);
        if (t) vars[cssVar] = t;
    };
    p("bubblePadding", "--pi-bubble-padding");
    p("inputPadding", "--pi-input-padding");
    p("noticeItemPadding", "--pi-notice-item-padding");

    const color = parse(COLOR_RULE_CONFIG_KEY, COLOR_RULE_SCHEMA, "颜色规则");
    const c = (id: string, cssVar: string): void => {
        const t = textValue(color, id);
        if (t) vars[cssVar] = t;
    };
    c("bgUser", "--pi-bg-user");
    c("bgThinking", "--pi-bg-thinking");
    c("bgText", "--pi-bg-text");
    c("bashBg", "--pi-bash-bg");
    c("compactedBg", "--pi-compacted-bg");
    c("compactedSplitBg", "--pi-compacted-split-bg");
    c("borderUser", "--pi-border-user");
    c("borderBubble", "--pi-border-bubble");
    c("borderTool", "--pi-border-tool");

    return { vars, bad };
}
