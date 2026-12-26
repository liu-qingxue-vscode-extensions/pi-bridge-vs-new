/**
 * chat/after-turn-abort - 交互页「本轮交互提交后立即中断」的精确触发时机
 *
 * 语义：交互答案已发出后，不立刻 abort（否则会打断正在执行的工具/命令）。
 * 等当前这一轮的工具执行全部结束、即将进入下一次模型请求前，再走统一中断：
 *   · 有活动工具时：等最后一次 tool_execution_end；
 *   · 没有工具（纯扩展命令/轮次内交互）：等 turn_end；
 *   · run 已自然结束（agent_settled）：取消，不打扰。
 */
import type { PiAllEvent } from "../../types/pi-type.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("chat-after-turn-abort");

export interface AfterTurnAbortDeps {
    runtime: AgentRuntime;
    abort: () => void | Promise<void>;
}

export class AfterTurnAbort {
    private armed = false;
    private readonly activeTools = new Set<string>();

    constructor(private readonly deps: AfterTurnAbortDeps) {}

    /** 交互页勾选后调用；要求当前确实有运行中的 agent 轮次 */
    arm(): void {
        if (this.deps.runtime.getFacts().agent !== "running") {
            log.info("交互页请求本轮后中断，但当前没有运行中的任务，忽略");
            return;
        }
        this.armed = true;
        log.info(`已登记：本轮工具/交互结束后、下一次模型请求前中断(活动工具=${this.activeTools.size})`);
    }

    onEvent(event: PiAllEvent): void {
        if (event.type === "tool_execution_start" && event.toolCallId) {
            this.activeTools.add(event.toolCallId);
        } else if (event.type === "tool_execution_end" && event.toolCallId) {
            this.activeTools.delete(event.toolCallId);
            if (this.armed && this.activeTools.size === 0) {
                this.fire("工具执行完成");
            }
            return;
        } else if (event.type === "agent_settled") {
            this.activeTools.clear();
            if (this.armed) {
                this.armed = false;
                log.info("本轮已自然结束，取消待执行的中断");
            }
            return;
        } else if (event.type === "turn_end") {
            // 纯轮次内交互（没有工具生命周期）→ 以 turn_end 作为本轮结束边界
            if (this.armed) this.fire("轮次结束");
        }
    }

    private fire(reason: string): void {
        this.armed = false;
        log.info(`${reason} → 执行本轮交互后的延迟中断`);
        void this.deps.abort();
    }
}
