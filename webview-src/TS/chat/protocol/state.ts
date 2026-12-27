/**
 * protocol/state.ts - 跨 host / patch / snapshot 共享的协议状态
 */
import { messagesEl } from "../dom.js";
import { rememberCmdSummary } from "./rules.js";

/** 命令摘要暂存表：重放时 cmdSummary 可能先于 snapshot 气泡到达，先存后补填 */
export const cmdCache = new Map<string, string[]>();

/** 写入命令摘要缓存（空命令忽略；超过上限自动清空防无限增长） */
export function cacheCmdSummary(callId: string, commands: string[] | undefined): boolean {
    return rememberCmdSummary(cmdCache, callId, commands);
}

/** 按 callId 找工具气泡 */
export function findTool(callId: string): HTMLElement | null {
    return messagesEl.querySelector(
        '.bubble.tool[data-call-id="' + callId + '"]',
    ) as HTMLElement | null;
}
