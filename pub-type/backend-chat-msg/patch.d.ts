import { ToolData } from "./tool-block.js"
import { CompactionReason } from "./compaction.js"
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
        stopReason: "aborted" | "length" | "unknown" | "error";
        usage: {
            input?: number;
            output?: number;
            cacheRead?: number;
            totalTokens?: number;
            cost?: { total?: number };
        };
        /** 没用????? */
        model?: string;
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
    | { kind: "thinkStart" }
    | { kind: "thinkEnd" }
    | { kind: "toolStart"; callId: string; name: string }
    | { kind: "toolEnd"; args: ToolData }
    | { kind: "toolArgs"; text: string }
    | { kind: "toolResult"; callId: string; args: ToolData }
    | { kind: "toolExecStart"; callId: string; args?: ToolData }
    | { kind: "toolExecUpdate"; callId: string; args: ToolData }
    | { kind: "toolExecEnd"; callId: string; args: ToolData }
    | {
        kind: "notice";
        uiNotice: {
            id: number;
            text: string;
            level: string;
            time: number;
        }
    }
    | { kind: "noticeRemove"; id: number }
    ;