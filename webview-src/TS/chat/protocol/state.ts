/**
 * protocol/state.ts - 跨 host / patch / snapshot 共享的协议状态
 */
import { messagesEl } from "../dom.js";
import { rememberCmdSummary } from "./rules.js";

/** 命令摘要暂存表：重放时 cmdSummary 可能先于 snapshot 气泡到达，先存后补填 */
export const cmdCache = new Map<string, string[]>();
/** bash 逐句展示行缓存（和 commands 同步补填） */
export const cmdLinesCache = new Map<string, string[]>();

/** 写入命令摘要缓存（空命令忽略；超过上限自动清空防无限增长） */
export function cacheCmdSummary(
    callId: string,
    commands: string[] | undefined,
    commandLines?: string[],
): boolean {
    const changedCommands = rememberCmdSummary(cmdCache, callId, commands);
    const changedLines = rememberCmdSummary(cmdLinesCache, callId, commandLines);
    return changedCommands || changedLines;
}

/** 取某工具气泡的摘要补丁字段 */
export function cmdSummaryFor(callId: string): { commands?: string[]; commandLines?: string[] } {
    const commands = cmdCache.get(callId);
    const commandLines = cmdLinesCache.get(callId);
    return {
        ...(commands ? { commands } : {}),
        ...(commandLines ? { commandLines } : {}),
    };
}

/** 按 callId 找工具气泡 */
export function findTool(callId: string): HTMLElement | null {
    return messagesEl.querySelector(
        '.bubble.tool[data-call-id="' + callId + '"]',
    ) as HTMLElement | null;
}
