/**
 * tool-picker - 识别 pi-tool-picker 的 editor 交互暗号并解析工具列表
 *
 * 协议：title === "pi-tool-picker" 或 prefill 以 "@@pi-tool-picker@@" 开头；
 * 标记后第一行起是 JSON（tools 列表）。无法识别/解析失败返回 undefined → 降级普通 editor。
 */
import type { ToolPickerReq, ToolPickerTool } from "../../pub-type/backend-interaction-msg.js";

export const TOOL_PICKER_TITLE = "pi-tool-picker";
export const TOOL_PICKER_MARKER = "@@pi-tool-picker@@";

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTool(raw: unknown): ToolPickerTool | undefined {
    if (!isRecord(raw) || typeof raw.name !== "string" || !raw.name.trim()) return undefined;
    const tool: ToolPickerTool = { name: raw.name.trim() };
    if (typeof raw.description === "string") tool.description = raw.description;
    if (typeof raw.enabled === "boolean") tool.enabled = raw.enabled;
    return tool;
}

export function parseToolPicker(title: unknown, prefill: unknown): ToolPickerReq | undefined {
    if (typeof prefill !== "string") return undefined;
    const markerByTitle = title === TOOL_PICKER_TITLE;
    const markerByPrefill = prefill.startsWith(TOOL_PICKER_MARKER);
    if (!markerByTitle && !markerByPrefill) return undefined;

    let body = prefill;
    if (prefill.startsWith(TOOL_PICKER_MARKER)) {
        body = prefill.slice(TOOL_PICKER_MARKER.length).replace(/^\r?\n/, "");
    }
    let raw: unknown;
    try {
        raw = JSON.parse(body);
    } catch {
        return undefined;
    }
    if (!isRecord(raw) || !Array.isArray(raw.tools)) return undefined;
    const tools: ToolPickerTool[] = [];
    for (const item of raw.tools) {
        const tool = parseTool(item);
        if (tool) tools.push(tool);
    }
    if (tools.length === 0) return undefined;
    return {
        version: typeof raw.version === "number" ? raw.version : 1,
        ...(raw.multiSelect === false ? { multiSelect: false } : { multiSelect: true }),
        ...(typeof raw.title === "string" ? { title: raw.title } : {}),
        tools,
    };
}

/** 默认选中的工具名（按列表顺序） */
export function defaultToolNames(picker: ToolPickerReq): string[] {
    return picker.tools.filter((t) => t.enabled !== false).map((t) => t.name);
}

/** 把答案文本解析成选中工具名；没给过答案时使用默认 enabled */
export function selectedToolNames(picker: ToolPickerReq, value: string | undefined): string[] {
    if (value === undefined) return defaultToolNames(picker);
    const picked = new Set(value.split(/\r?\n/).filter(Boolean));
    return picker.tools.filter((t) => picked.has(t.name)).map((t) => t.name);
}
