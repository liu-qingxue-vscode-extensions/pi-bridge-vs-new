import type { PiStateBadge, PiStateFacts } from "../../pub-type/backend-chat-msg/pi-status.js";
import { badge } from "./pi-state-badge.js";

/** 工具命令摘要截断：最多展示 3 个命令 / 32 字符，其余省略（完整内容放 title） */
const TOOL_COMMAND_MAX_COUNT = 3;
const TOOL_COMMAND_MAX_CHARS = 32;

function summarizeCommands(commands: readonly string[]): string {
    const unique = [...new Set(commands.map((c) => c.trim()).filter(Boolean))];
    if (!unique.length) return "";
    const shown = unique.slice(0, TOOL_COMMAND_MAX_COUNT);
    let text = shown.join(", ");
    const rest = unique.length - shown.length;
    if (rest > 0) text += ` +${rest}`;
    if (text.length > TOOL_COMMAND_MAX_CHARS) {
        text = text.slice(0, TOOL_COMMAND_MAX_CHARS - 1) + "…";
    }
    return text;
}

/** 工具开始执行的顶栏事件（也供异步补齐 bash 命令后刷新） */
export function toolEventBadge(
    callId: string,
    name: string,
    commands: readonly string[],
): PiStateBadge {
    const safeName = name || "工具";
    const cmds = summarizeCommands(commands);
    const label = cmds ? `工具 ${safeName}: ${cmds}` : `工具 ${safeName}`;
    const fullCmds = commands.length ? ` · 命令：${commands.join(", ")}` : "";
    return badge(`tool:${callId}`, label, "busy", `正在执行工具：${safeName}${fullCmds}`);
}

/** 异步 bash 命令解析完成后：更新工具事实，同时刷新仍是该工具的 lastEvent */
export function updateToolCommands(
    facts: PiStateFacts,
    callId: string,
    commands: string[],
): PiStateFacts {
    const tools = facts.activity.tools.map((t) =>
        t.callId === callId ? { ...t, commands } : t,
    );
    const tool = tools.find((t) => t.callId === callId);
    const cur = facts.activity.lastEvent;
    const lastEvent =
        tool && cur && cur.key === `tool:${callId}`
            ? toolEventBadge(callId, tool.name, commands)
            : cur;
    return { ...facts, activity: { ...facts.activity, tools, lastEvent } };
}
