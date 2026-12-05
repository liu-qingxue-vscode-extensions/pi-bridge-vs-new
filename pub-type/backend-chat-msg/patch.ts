import { ToolData } from "./tool-block.js"
export type Patch =
    {
        kind: "startBubble"; role: "user" | ""; text: string;
    }
    | { kind: "append"; block: "thinking" | "text"; text: string; }
    | {
        kind: "endBubble"; stopReason?: "aborted" | "length" | "error";
        usage: {
            input?: number;
            output?: number;
            cacheRead?: number;
            totalTokens?: number;
            cost?: { total?: number };
        };
        /** 没用????? */
        model: string;
    }
    | {
        kind: "retryNotice";
        /** 自定义的嵌套一层 */
        retryPatch: {
            attempt?: number;
            maxAttempts?: number;
            delayMs?: number;
            message?: string;
            final?: boolean;
            success?: boolean;
        }
    }
    | {
        kind: "compactionBubble";
        compactionData: {
            compId?: string;
            summary: string;
            tokensBefore?: number;
            time?: string;
        }
    }
    | {
        kind: "compaction"; phase: "start" | "end";
        data: {
            reason?: string;
            aborted?: boolean;
            willRetry?: boolean;
            errorMessage?: string;
            tokensBefore?: number;
            tokensAfter?: number;
        }
    }
    | { kind: "toolStart"; callId: string; name: string }
    | { kind: "thinkStart" }
    | { kind: "thinkEnd" }
    | { kind: "toolArgs"; text: string }
    | { kind: "toolEnd"; args: ToolData }
    | { kind: "toolResult"; callId: string; args: ToolData }
    | { kind: "toolExecStart"; callId: string; args: ToolData }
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