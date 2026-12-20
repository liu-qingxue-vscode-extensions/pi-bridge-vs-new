/**
 * runtime/agent-runtime.ts - AgentRuntime: 活跃作业的唯一仲裁者
 *
 * [它是什么]
 *   ① 唯一事实源 RuntimeFacts(agent / compaction / transport) —— 由 pi 事件归约
 *   ② 事件驱动的等待原语(whenAgentIdle / whenCompactionIdle) —— 不再 setTimeout 轮询
 *   ③ 统一中断闸门 guard(动作): 查策略 → 弹确认 → abort 并等空闲 → 执行动作
 *
 * [从属关系]
 *   只依赖 pi 的 onEvent/send(协议层) + 注入的 confirm/warn(展示层)
 *   不 import vscode(可单测); 视图/动作/ChatHost 都读同一个 runtime
 */
import type { PiAllEvent, RpcCommand, RpcResponse } from "../types/pi-type.js";
import { createVSLogger } from "../logger.js";
import {
    decideIntent,
    type GuardDecision,
    type GuardedAction,
    type RuntimeFacts,
} from "./policy.js";

const log = createVSLogger("runtime");

/** 等待空闲的兜底超时(异常情况下不能把 UI 挂死) */
const IDLE_WAIT_TIMEOUT_MS = 3000;

export interface ConfirmOptions {
    title: string;
    detail: string;
    confirmLabel: string;
}

export interface RuntimePi {
    onEvent(handler: (event: PiAllEvent) => void): () => void;
    send(command: RpcCommand): Promise<RpcResponse>;
}

export interface AgentRuntimeDeps {
    pi: RuntimePi;
    /** 原生模态确认(由 main 注入 vscode.window.showWarningMessage) */
    confirm: (opts: ConfirmOptions) => Promise<boolean>;
    /** 拒绝/提示消息(由 main 注入) */
    warn: (message: string) => void;
}

export type GuardOutcome<T> =
    | { status: "done"; value: T }
    | { status: "cancelled" }
    | { status: "rejected"; message: string };

export class AgentRuntime {
    private facts: RuntimeFacts = { agent: "idle", compaction: "idle", transport: "ready" };
    private readonly agentIdleWaiters = new Set<() => void>();
    private readonly compactionIdleWaiters = new Set<() => void>();
    private readonly unsub: () => void;

    constructor(private readonly deps: AgentRuntimeDeps) {
        this.unsub = deps.pi.onEvent((event) => this.onEvent(event));
    }

    dispose(): void {
        this.unsub();
    }

    /** 当前事实快照(拷贝, 防止外部直接改) */
    getFacts(): RuntimeFacts {
        return { ...this.facts };
    }

    /** 纯判定(不发副作用) */
    evaluate(action: GuardedAction): GuardDecision {
        return decideIntent(action, this.facts);
    }

    /**
     * 统一中断闸门
     *   · allow   → 直接执行
     *   · reject  → 提示并返回 rejected
     *   · confirm → 弹确认; 确认后发 abort 并等空闲, 再执行 run
     */
    async guard<T>(action: GuardedAction, run: () => Promise<T>): Promise<GuardOutcome<T>> {
        const decision = this.evaluate(action);
        if (decision.kind === "reject") {
            this.deps.warn(decision.message);
            return { status: "rejected", message: decision.message };
        }

        if (decision.kind === "confirm") {
            const ok = await this.deps.confirm({
                title: decision.title,
                detail: decision.detail,
                confirmLabel: decision.confirmLabel,
            });
            if (!ok) return { status: "cancelled" };
            await this.abortActiveAndWait();
        }

        const value = await run();
        return { status: "done", value };
    }

    /**
     * 中断当前活跃作业(回复 / 压缩)并等它们都归零
     *   pi 的 RPC abort: session.abort() 内部同时 abortCompaction + agent.abort + waitForIdle
     *   (回执可能早于 compaction_end 事件 → 再按事件等一次)
     */
    async abortActiveAndWait(): Promise<void> {
        const busy = this.facts.agent === "running" || this.facts.compaction === "compacting";
        if (!busy) return;
        try {
            await this.deps.pi.send({ type: "abort" });
        } catch (err) {
            log.warn(`发送 abort 失败: ${err instanceof Error ? err.message : String(err)}`);
        }
        await Promise.all([this.whenAgentIdle(), this.whenCompactionIdle()]);
    }

    /** 等 agent 空闲(已空闲立即返回; 超时只告警) */
    whenAgentIdle(): Promise<void> {
        return this.waitUntil(
            () => this.facts.agent === "idle",
            this.agentIdleWaiters,
            "agent idle",
        );
    }

    whenCompactionIdle(): Promise<void> {
        return this.waitUntil(
            () => this.facts.compaction === "idle",
            this.compactionIdleWaiters,
            "compaction idle",
        );
    }

    /** 包住一次进程重启: 期间其他破坏性意图都会被拒绝 */
    async duringReload<T>(fn: () => Promise<T>): Promise<T> {
        this.setFacts({ ...this.facts, transport: "reloading" });
        try {
            return await fn();
        } finally {
            this.setFacts({ ...this.facts, transport: "ready" });
        }
    }

    /**
     * 会话被替换(新会话/切换/分叉)后用
     *   旧会话上残留的活跃事实强制归零(防御性: 正常 abort 已经清过)
     */
    noteSessionReplaced(): void {
        this.setFacts({ ...this.facts, agent: "idle", compaction: "idle" });
    }

    // ═══════════════════════════════════════════════════
    //  事件归约
    // ═══════════════════════════════════════════════════

    private onEvent(event: PiAllEvent): void {
        if (event.type === "agent_start") {
            this.setFacts({ ...this.facts, agent: "running" });
        } else if (event.type === "agent_settled") {
            this.setFacts({ ...this.facts, agent: "idle" });
        } else if (event.type === "compaction_start") {
            this.setFacts({ ...this.facts, compaction: "compacting" });
        } else if (event.type === "compaction_end") {
            this.setFacts({ ...this.facts, compaction: "idle" });
        } else if (event.type === "pi_exit") {
            // 进程退出: 活跃事实归零(否则等待者永远挂住)
            this.setFacts({ ...this.facts, agent: "idle", compaction: "idle" });
        } else if (event.type === "response" && event.success) {
            this.onResponse(event);
        }
    }

    private onResponse(event: Extract<RpcResponse, { success: true }>): void {
        switch (event.command) {
            case "new_session":
            case "switch_session":
                if (event.data.cancelled) return;
                this.noteSessionReplaced();
                return;
            case "fork":
            case "clone":
                if (event.data.cancelled) return;
                this.noteSessionReplaced();
                return;
            case "abort":
                // abort 回执 = pi 已 waitForIdle(agent 肯定停了; compaction 以事件为准)
                this.setFacts({ ...this.facts, agent: "idle" });
                return;
            default:
                return;
        }
    }

    private setFacts(next: RuntimeFacts): void {
        const prev = this.facts;
        this.facts = next;
        if (prev.agent !== next.agent || prev.compaction !== next.compaction) {
            if (next.agent === "idle") this.flush(this.agentIdleWaiters);
            if (next.compaction === "idle") this.flush(this.compactionIdleWaiters);
        }
    }

    private flush(waiters: Set<() => void>): void {
        const fns = [...waiters];
        waiters.clear();
        for (const fn of fns) fn();
    }

    private waitUntil(
        predicate: () => boolean,
        waiters: Set<() => void>,
        label: string,
    ): Promise<void> {
        if (predicate()) return Promise.resolve();
        return new Promise<void>((resolve) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const done = (): void => {
                if (timer !== undefined) clearTimeout(timer);
                waiters.delete(done);
                resolve();
            };
            timer = setTimeout(() => {
                waiters.delete(done);
                log.warn(`等待 ${label} 超时(${IDLE_WAIT_TIMEOUT_MS}ms), 继续执行`);
                resolve();
            }, IDLE_WAIT_TIMEOUT_MS);
            waiters.add(done);
        });
    }
}
