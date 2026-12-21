import { ToolData } from "./tool-block.js"
import { CompactionReason } from "./compaction.js"
import { SystemContextData } from "./system.js"
import { Usage, UiNotice } from "./snapshot.js"
// 将一个巨大的联合类型按一个字段的取值提出其中一个分支。
export type PatchOf<K extends ChatPatch["kind"]> = Extract<ChatPatch,
    { kind: K }>;
export type ChatPatch =
    {
        kind: "startBubble";
        role: "user" | "assistant";
        text: string;
    }
    | {
        kind: "append";
        block: "thinking" | "text";
        text: string;
    }
    | {
        kind: "endBubble";
        /** 异常结束才有值; 正常结束 = null(前端不加提示行) */
        stopReason: "aborted" | "length" | "unknown" | "error" | null;
        usage: Usage | null;
        model: string | null;
    }
    | {
        kind: "retryNotice";
        /** retryNotice 补丁的字段 */
        retryPatch: {
            attempt?: number;
            maxAttempts?: number;
            delayMs?: number;
            message?: string;
            final?: boolean;
            success?: boolean;
        }
    } | {
        kind: "retryNoticeTrue";
        /** retryNotice 补丁的字段 */
        retryPatch: {
            attempt: number;
            maxAttempts: number;
            delayMs: number;
            message: string;
            final: boolean;
            success: boolean;
        }
    } | {
        kind: "retryNoticeFalse";
        /** retryNotice 补丁的字段 */
        retryPatch: {
            attempt: number;
            maxAttempts: number;
            delayMs: number;
            message: string;
        }
    }
    | {
        kind: "customBubble";
        customData: {
            /** 扩展自定义类型(如 mode-guard-notice) */
            customType: string;
            /** 正文(markdown / 纯文本) */
            text: string;
            /** 发生时间(ISO 串, 可空) */
            time?: string;
        }
    }
    | {
        kind: "systemBubble";
        systemData: SystemContextData;
    }
    | {
        kind: "compactionBubble";
        compId?: string;
        compactionData: {
            summary: string;
            tokensBefore?: number;
            time?: string;
        }
    }
    | {
        kind: "compactionStart";
        payload: {
            reason: CompactionReason;
        }
    } |
    {
        kind: "compactionEnd";
        payload: {
            reason?: CompactionReason;
            aborted?: boolean;
            willRetry?: boolean;
            errorMessage?: string;
            tokensBefore?: number;
            tokensAfter?: number;
        }
    }
    | {
        /** 历史重放时切换"以下气泡属于已压缩区段"的标记 */
        kind: "compactedMark";
        on: boolean;
    }
    | { kind: "thinkStart" }
    | { kind: "thinkEnd" }
    | { kind: "toolStart"; callId: string; name: string }
    | { kind: "toolEnd"; callId: string; args: ToolData }
    | { kind: "toolArgs"; callId: string; text: string }
    | { kind: "toolResult"; callId: string; args: ToolData }
    | { kind: "toolExecStart"; callId: string; args?: ToolData }
    | { kind: "toolExecUpdate"; callId: string; args: ToolData }
    | { kind: "toolExecEnd"; callId: string; args: ToolData }
    | {
        kind: "notice";
        uiNotice: UiNotice;
    }
    | { kind: "noticeRemove"; id: number }
    ;