/** pi 进程生命周期（宿主观察到的进程状态） */
export type PiProcessState =
    | { kind: "stopped" }
    | { kind: "starting" }
    | { kind: "ready" }
    | { kind: "exited"; code: number | null; signal: string | null }
    | { kind: "failed"; error: string };

export type PiStreamState = "idle" | "thinking" | "text" | "toolcall";

export type PiCompactionState = "idle" | "compacting";

export type PiRetryState =
    | { kind: "idle" }
    | { kind: "agent"; attempt: number; maxAttempts: number | null; error: string | null }
    | { kind: "summarizing"; attempt: number | null; maxAttempts: number | null; error: string | null };

export interface ActiveToolFact {
    callId: string;
    name: string;
    /** bash 命令经 AST 解析出的主体命令名（其他工具为空数组） */
    commands: string[];
}

/** pi 运行期活动事实（全部来自 pi 事件归约） */
export interface PiActivityFacts {
    agent: "idle" | "running";
    stream: PiStreamState;
    compaction: PiCompactionState;
    retry: PiRetryState;
    tools: ActiveToolFact[];
    queue: { steering: number; followUp: number };
}

/** 顶栏 pi 状态项目的完整事实快照 */
export interface PiStateFacts {
    process: PiProcessState;
    activity: PiActivityFacts;
}

export type PiStateTone = "muted" | "ok" | "busy" | "warn" | "error";

/** 顶栏渲染用的一个状态文本项（由 facts 纯函数派生） */
export interface PiStateBadge {
    key: string;
    label: string;
    tone: PiStateTone;
    title: string;
}
