import { PiAllEvent } from "./pi-type";
import { railCommandsPayload, SnapBlock, patchPayloadValue } from "./backend-type"
export type BackendMessage = DebugMessage | Chat
export type Chat =
    { kind: "railCommands"; payload: railCommandsPayload }
    | {
        "kind": "proposalList"; payload: {
            items: {
                proposalId: string;
                file: string;
                startLine?: number;
                endLine?: number;
                status: "pending" | "accepted" | "rejected";
                invalid?: string;
            };
            autoContinue: boolean;
        }
    } | { kind: "styleVars", payload: Record<string, string> } // !!这里的键是vs设置名
    | { kind: "promptGate"; payload: { allowed?: boolean; reason?: string } }
    | { kind: "cmdSummary"; payload: { callId?: string; commands?: string[] } }
    | { kind: "cwd"; payload: string | { path?: string; short?: string } }
    | { kind: "agentState"; payload: "working" | "idle" }
    | {
        kind: "snapshot"; payload: {
            bubbles?: {
                role: string;
                blocks: SnapBlock[];
                usage?: unknown;
                model?: string;
                /** B45:这条属于"已被压缩"那段吗(只有完整历史面板会带 )*/
                compacted?: boolean;
            }[];
            notices?: {
                id: number;
                text: string;
                level: string;
                time: number;
            }[]
        }
    }
    //??????????
    | { kind: "patch"; payload: Record<string, patchPayloadValue> }
    | {
        kind: "modelInfo"; payload: {
            model?: string;
            provider?: string;
            thinkingLevel?: string;
        }
    }
    //??????
    | {
        kind: "theme"; payload: {
            kind?: number;
            name?: string;
            theme?: {
                name?: string;
                type?: string;
                colors?: Record<string, string>;
                tokenColors?: unknown[];
            }
        }
    }
    | {
        kind: "commands"; payload: {
            commands?: {
                name: string;
                description?: string;
                /** extension = pi.registerCommand / prompt = 模板 / skill = 技能 */
                source?: string;
            }[]
        }
    }
    | {
        kind: "interactionHint"; payload: {
            active: boolean;
            id?: string;
            title?: string;
        }
    }
    | { kind: "focusInput" }
    | { kind: "insertToInput"; payload: { text?: string } }
    | { kind: "sendText"; payload: { text?: string } }
    | {
        kind: "modelList"; payload:
        { provider: string; id: string; name?: string; current?: boolean }[]
    }
    | {
        kind: "thinkingLevels";
        payload: { levels?: string[]; current?: string }
    }
    | { kind: "queueUpdate"; payload: { steering?: string[] } }
    | { kind: "inserting"; payload: { text?: string } }
    | { kind: "toggleNotices" }
    | { kind: "sessionTitle"; payload: string }
    | { kind: "noticesCleared" }
    ;
export type DebugMessage =
    // debug板子
    {
        kind: "debug-fold"; label: string; count: number; ts: number,
    } | {
        kind: "debug", payload: PiAllEvent, ts: string
    } | { kind: "debug-clear" };
// 
;