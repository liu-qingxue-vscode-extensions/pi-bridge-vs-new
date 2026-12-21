/**
 * system-context - 把 pi 的 role="system" 消息解析成纯展示数据
 *
 * [来源] 实时 RPC message_start / 会话文件 type=message 的 role=system
 * [形态] 初始系统提示带全量 sections + toolsAdded；
 *        后续上下文变化只带变更的 sections / toolsAdded / toolsRemoved
 * 只做字段读取与校验，不参与任何状态判断。
 */
import type { SystemContextData, SystemToolDecl } from "../../pub-type/backend-chat-msg/system.js";

function isObj(v: unknown): v is object {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function prop(obj: object, key: string): unknown {
    return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

function readTime(v: unknown): string | null {
    if (typeof v === "number" && Number.isFinite(v)) {
        try {
            return new Date(v).toISOString();
        } catch {
            return null;
        }
    }
    if (typeof v === "string" && v.trim()) return v;
    return null;
}

function readSections(raw: unknown, content: unknown): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    if (isObj(raw)) {
        for (const [key, value] of Object.entries(raw)) {
            if (typeof value === "string") out[key] = value;
            else if (value === null) out[key] = null;
            else if (value !== undefined) {
                try {
                    out[key] = JSON.stringify(value);
                } catch {
                    // 不可序列化的值跳过，不污染展示
                }
            }
        }
    }
    // 有些 system 消息只有 content 没有 sections（例如强制提示）
    if (Object.keys(out).length === 0 && typeof content === "string" && content.trim()) {
        out.content = content;
    }
    return out;
}

function readTool(raw: unknown): SystemToolDecl | null {
    if (!isObj(raw)) return null;
    const nameRaw = prop(raw, "name");
    if (typeof nameRaw !== "string" || !nameRaw.trim()) return null;
    const descRaw = prop(raw, "description");
    const paramsRaw = prop(raw, "parameters");
    return {
        name: nameRaw.trim(),
        description: typeof descRaw === "string" ? descRaw : "",
        parameters: paramsRaw === undefined ? null : paramsRaw,
    };
}

function readToolsAdded(raw: unknown): SystemToolDecl[] {
    if (!Array.isArray(raw)) return [];
    const out: SystemToolDecl[] = [];
    for (const item of raw) {
        const tool = readTool(item);
        if (tool) out.push(tool);
    }
    return out;
}

function readToolsRemoved(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    for (const item of raw) {
        if (typeof item === "string" && item.trim()) {
            out.push(item.trim());
            continue;
        }
        if (!isObj(item)) continue;
        const name = prop(item, "name");
        if (typeof name === "string" && name.trim()) out.push(name.trim());
    }
    return out;
}

/** 解析一条 system 消息；没有任何可展示内容时返回 null */
export function parseSystemContext(message: unknown): SystemContextData | null {
    if (!isObj(message)) return null;
    const sections = readSections(prop(message, "sections"), prop(message, "content"));
    const toolsAdded = readToolsAdded(prop(message, "toolsAdded"));
    const toolsRemoved = readToolsRemoved(prop(message, "toolsRemoved"));
    if (Object.keys(sections).length === 0 && toolsAdded.length === 0 && toolsRemoved.length === 0) {
        return null;
    }
    return {
        time: readTime(prop(message, "timestamp")),
        sections,
        toolsAdded,
        toolsRemoved,
    };
}
