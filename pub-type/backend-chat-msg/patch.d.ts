import { ToolData } from "./tool-block.js"
import { CompactionReason } from "./compaction.js"
import { SystemContextData } from "./system.js"
import { Usage, UiNotice } from "./snapshot.js"
import { EstimateData } from "./estimate.js"
// 将一个巨大的联合类型按一个字段的取值提出其中一个分支。
export type PatchOf<K extends ChatPatch["kind"]> = Extract<ChatPatch,
    { kind: K }>;
export type ChatPatch =
    {
        kind: "startBubble";
        role: "user" | "assistant";
        text: string;
        /** 历史重放算好的块级估算；实时流由前端估算，不填 */
        estimate?: EstimateData | null;
    }
    | {
        kind: "append";
        block: "thinking" | "text";
        text: string;
        /** 历史重放算好的块级估算；实时流由前端估算，不填 */
        estimate?: EstimateData | null;
    }
    | {
        kind: "endBubble";
        /** 异常结束才有值; 正常结束 = null(前端不加提示行) */
        stopReason: "aborted" | "length" | "unknown" | "error" | null;
        usage: Usage | null;
        model: string | null;
        /** 一次模型回答的耗时（毫秒；有值时才带） */
        durationMs?: number | null;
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
        estimate?: EstimateData | null;
        customData: {
            /** 扩展自定义类型(如 mode-guard-notice) */
            customType: string;
            /** 正文(markdown / 纯文本) */
            text: string;
            /** 发生时间(ISO 串, 可空) */
            time?: string;
            /** 自定义消息 details（如提案决定/审核结果，用于工具块着色） */
            customDetails?: unknown;
        }
    }
    | {
        kind: "systemBubble";
        estimate?: EstimateData | null;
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
    | { kind: "toolEnd"; callId: string; args: ToolData; estimate?: EstimateData | null }
    | { kind: "toolArgs"; callId: string; text: string }
    | { kind: "toolResult"; callId: string; args: ToolData; estimate?: EstimateData | null }
    | { kind: "toolExecStart"; callId: string; args?: ToolData }
    | { kind: "toolExecUpdate"; callId: string; args: ToolData }
    | { kind: "toolExecEnd"; callId: string; args: ToolData }
    | {
        kind: "notice";
        uiNotice: UiNotice;
    }
    | {
        /** 扩展 setStatus 状态更新（key 首次出现时按到达顺序注册） */
        kind: "extStatus";
        key: string;
        text: string | null;
    }
    | { kind: "noticeRemove"; id: number }
    ;