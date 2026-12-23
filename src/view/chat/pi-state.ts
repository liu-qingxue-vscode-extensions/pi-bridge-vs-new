/**
 * view/chat/pi-state.ts - 顶栏 pi 状态跟踪器
 *
 * 把 pi 事件流归约成 PiStateFacts，变化时推给 chat webview。
 * 归约规则与展示派生都在 src/bridge/pi-state.ts（纯函数，可单测）。
 */
import type { PiAllEvent } from "../../types/pi-type.js";
import type { PiStateFacts } from "../../../pub-type/backend-chat-msg/index.js";
import { initialPiStateFacts, reducePiState } from "../../bridge/pi-state.js";
import { extractCommands } from "../../bridge/cmd-summary.js";

export type ChatPost = (kind: string, payload?: unknown) => void;

export class PiStateTracker {
    private facts: PiStateFacts = initialPiStateFacts();
    private lastJson = JSON.stringify(this.facts);

    constructor(private readonly post: ChatPost) {}

    snapshot(): PiStateFacts {
        return this.facts;
    }

    /** webview 重建时重推当前快照 */
    repost(): void {
        this.lastJson = JSON.stringify(this.facts);
        this.post("piState", this.facts);
    }

    /** 收到 pi 事件（无关事件不会产生推送） */
    onEvent(event: PiAllEvent): void {
        this.applyFacts(reducePiState(this.facts, event));

        // bash 工具：用已有 AST 解析拿主体命令列表，异步补进当前工具事实
        if (event.type === "tool_execution_start" && event.toolName === "bash") {
            const callId = event.toolCallId || event.toolName;
            const args: unknown = event.args;
            const raw =
                args && typeof args === "object"
                    ? Object.getOwnPropertyDescriptor(args, "command")?.value
                    : undefined;
            const command = typeof raw === "string" ? raw : "";
            if (command.trim()) void this.loadBashCommands(callId, command);
        }
    }

    private applyFacts(next: PiStateFacts): void {
        const json = JSON.stringify(next);
        if (json === this.lastJson) return;
        this.facts = next;
        this.lastJson = json;
        this.post("piState", next);
    }

    /** 异步解析 bash 命令主体；工具已结束时丢弃结果 */
    private async loadBashCommands(callId: string, command: string): Promise<void> {
        try {
            const commands = await extractCommands(command);
            if (!commands.length) return;
            if (!this.facts.activity.tools.some((t) => t.callId === callId)) return;
            this.applyFacts({
                ...this.facts,
                activity: {
                    ...this.facts.activity,
                    tools: this.facts.activity.tools.map((t) =>
                        t.callId === callId ? { ...t, commands } : t,
                    ),
                },
            });
        } catch {
            // 解析失败保持只有工具名，不影响其他状态
        }
    }
}
