
// ================= chat =========================
// railCommands
export { CmdItem } from "./rail-cmd.js"
// froposalList
export { ProposalItem } from "./proposal.js"
// ToolSnapBlock
export {
    ToolBlockFields, CompactionFields, CustomBlockFields, ToolData, SnapBlock
} from "./tool-block.js"
// system context
export { SystemContextData, SystemToolDecl, SystemBlockFields } from "./system.js"
//snapshot
export { UiNotice, Usage, NoticeLevel, SessionUsage, SessionUsageUpdate } from "./snapshot.js"
// estimate
export { EstimateData, ModelPrice } from "./estimate.js"
// extension setStatus 状态栏
export { ExtStatusItem } from "./ext-status.js"
// patch
export { ChatPatch, PatchOf } from "./patch.js"
// commands
export { PiCommand } from "./pi-cmd.js"
// styleVars
export { StyleVarsName, toggle } from "./style-vars.js"
// pi 当前状态
export type * from "./pi-status.js";
export type { ChatShortcutConfig } from "./shortcuts.js";
import { CmdItem } from "./rail-cmd.js"
import { ProposalItem } from "./proposal.js"
import { SnapBlock } from "./tool-block.js"
import { UiNotice, Usage, SessionUsage, SessionUsageUpdate } from "./snapshot.js"
import { ModelPrice } from "./estimate.js"
import { ExtStatusItem } from "./ext-status.js"
import { ChatPatch } from "./patch.js"
import type { ThinkingLevel, InsertMode } from "../frontend-msg.js"
export type { InsertMode } from "../frontend-msg.js"
export interface QueueItemView {
    id: number;
    text: string;
    mode: InsertMode;
    source: "user" | "external";
}
import { PiCommand } from "./pi-cmd.js"
import type { PiStateFacts } from "./pi-status.js"
import type { ChatShortcutConfig } from "./shortcuts.js"
export type ChatMessage =
    { kind: "railCommands"; payload: CmdItem[] }
    | {
        "kind": "proposalList"; payload: {
            items: ProposalItem[];
            autoContinue: boolean;
        }
    } | {
        kind: "styleVars", payload: Record<StyleVarsName, string>
    } // !!这里的键是vs设置名
    /** 电池分母: 模型 id / provider/id → contextWindow(读 models.json + models-store.json) */
    | { kind: "modelLimits"; payload: Record<string, number> }
    /** 模型价目表: 模型 id / provider/id → { input, output }（每百万 token，估算费用用） */
    | { kind: "modelPrices"; payload: Record<string, ModelPrice> }
    /** 本会话累计用量（顶部状态行：累计费用 / 累计输出 / 累计缓存命中率） */
    | { kind: "sessionUsage"; payload: SessionUsageUpdate }
    | { kind: "promptGate"; payload: { allowed?: boolean; reason?: string } }
    | { kind: "cmdSummary"; payload: { callId: string; commands: string[]; commandLines?: string[] } }
    | { kind: "cwd"; payload: { path?: string; short?: string } }
    /** 当前 VS Code 工作区根目录（前端判断 grep 等范围是否在工作区内） */
    | { kind: "workspaceRoots"; payload: string[] }
    | { kind: "agentState"; payload: "working" | "idle" }
    | {
        kind: "snapshot"; payload: {
            bubbles: {
                role: "user" | "assistant" | "tool" | "compaction" | "custom" | "system";
                usage?: Usage;
                /** 是否已封口(流式结束) */
                done: boolean;
                model?: string;
                /** 一次模型回答的耗时（毫秒，来自 assistant 消息） */
                durationMs?: number;
                /** B45:这条属于"已被压缩"那段吗(只有完整历史面板会带 )*/
                compacted?: boolean;
                blocks: SnapBlock[];
            }[];
            notices: UiNotice[];
            /** 扩展通过 setStatus 注册的状态项（按注册顺序；text=null 表示已清空但保留位置） */
            statuses?: ExtStatusItem[];
        }
    }
    //??????????
    | { kind: "patch"; payload: ChatPatch }
    | {
        kind: "modelInfo"; payload: {
            model: string;
            provider: string;
            thinkingLevel: ThinkingLevel | null;
        }
    }
    //??????
    | {
        kind: "theme"; payload: {
            name: string;
            kind: number;
            theme?: unknown;
        }
    }
    | {
        kind: "commands"; payload: {
            /** pi 返回的命令对象 */
            commands: PiCommand[]
        }
    }
    | {
        kind: "interactionHint"; payload: {
            active: boolean;
            id?: string;
            title?: string;
        }
    }
    | { kind: "chatShortcuts"; payload: ChatShortcutConfig }
    | {
        kind: "emptyPageTips"; payload: {
            tips: { id: string; title: string; text: string; target: string }[];
        }
    }
    | { kind: "setInputText"; payload: { text: string } }
    //  思考过程翻译结果（前端只做临时 DOM 替换，不落盘）
    | {
        kind: "translateResult"; payload: {
            id: number;
            ok: boolean;
            text?: string;
            error?: string;
        }
    }
    | { kind: "focusInput" }
    | { kind: "insertToInput"; payload: { text: string } }
    | { kind: "sendText"; payload: { text: string } }
    | {
        kind: "modelList"; payload: {
            provider: string;
            id: string;
            name?: string;
            current?: boolean
        }[]
    }
    | {
        kind: "thinkingLevels"; payload: {
            levels?: ThinkingLevel[];
            current?: ThinkingLevel
        }
    }
    | {
        kind: "queueUpdate"; payload: {
            steering?: string[]
            followUp: string[]
        }
    }
    | { kind: "queueState"; payload: { items: QueueItemView[] } }
    | { kind: "toggleNotices" }
    | { kind: "sessionTitle"; payload: string }
    | { kind: "noticesCleared" }
    //  in-pi 扩展注入总开关状态（锁按钮显示/隐藏 + 弹窗关闭）
    | {
        kind: "inPiGate"; payload: {
            enabled: boolean;
            tools: { name: string; label: string; description: string }[];
        }
    }
    //  某个 in-pi 相关功能在关闭状态下被触发 → 让前端弹出锁/启用弹窗
    | { kind: "inPiGatePrompt" }
    //  通知/状态下拉板各自记住的高度（px；null = 用默认 CSS 高度）
    | {
        kind: "noticePanelHeights"; payload: {
            heights: { notices: number | null; status: number | null; progress: number | null };
        }
    }
    //  pi 当前状态事实（顶栏状态项）
    | { kind: "piState"; payload: PiStateFacts }
    //  聊天里剧本卡片的播放/删除动作结果（未找到 → 卡片按钮置灰）
    | {
        kind: "tourActionResult"; payload: {
            id: string;
            action: "play" | "delete";
            ok: boolean;
            missing?: boolean;
            cancelled?: boolean;
            error?: string;
            title?: string;
        }
    }
    ;