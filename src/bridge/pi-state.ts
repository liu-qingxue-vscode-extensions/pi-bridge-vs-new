/**
 * pi-state - pi 当前状态的纯归约与展示派生
 *
 * 分两层：
 *   PiStateFacts  宿主/前端共享的事实模型（进程生命周期 + 运行期活动）
 *   derivePiStateBadges  facts → 顶栏文本项（纯函数，方便以后增删展示项）
 */
import type { PiAllEvent } from "../../pub-type/pi-event.js";
import type {
    PiActivityFacts,
    PiRetryState,
    PiStateBadge,
    PiStateFacts,
} from "../../pub-type/backend-chat-msg/pi-status.js";

export function emptyPiActivity(): PiActivityFacts {
    return {
        agent: "idle",
        stream: "idle",
        compaction: "idle",
        retry: { kind: "idle" },
        tools: [],
        queue: { steering: 0, followUp: 0 },
    };
}

export function initialPiStateFacts(): PiStateFacts {
    return { process: { kind: "stopped" }, activity: emptyPiActivity() };
}

function withActivity(facts: PiStateFacts, patch: Partial<PiActivityFacts>): PiStateFacts {
    return { ...facts, activity: { ...facts.activity, ...patch } };
}

function resetProcess(facts: PiStateFacts, process: PiStateFacts["process"]): PiStateFacts {
    return { process, activity: emptyPiActivity() };
}

function numOrNull(v: unknown): number | null {
    return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** pi 事件 → 新事实（不可变归约；无关事件原样返回） */
export function reducePiState(facts: PiStateFacts, event: PiAllEvent): PiStateFacts {
    switch (event.type) {
        case "pi_starting":
            return resetProcess(facts, { kind: "starting" });
        case "pi_ready":
            return resetProcess(facts, { kind: "ready" });
        case "pi_start_failed":
            return resetProcess(facts, { kind: "failed", error: event.error });
        case "pi_exit":
            return resetProcess(facts, { kind: "exited", code: event.code, signal: event.signal });
        case "pi_spawn_error":
            return resetProcess(facts, { kind: "failed", error: event.text });
        case "pi_stdout_raw":
        case "stderr":
            return facts;

        case "agent_start":
            return withActivity(facts, { agent: "running", stream: "idle" });
        case "agent_settled": {
            const next = emptyPiActivity();
            next.queue = facts.activity.queue;
            return { ...facts, activity: next };
        }
        case "message_update": {
            const t = event.assistantMessageEvent.type;
            if (t === "thinking_start" || t === "thinking_delta" || t === "thinking_end") {
                return withActivity(facts, { stream: "thinking" });
            }
            if (t === "text_start" || t === "text_delta" || t === "text_end") {
                return withActivity(facts, { stream: "text" });
            }
            if (t === "toolcall_start" || t === "toolcall_delta" || t === "toolcall_end") {
                return withActivity(facts, { stream: "toolcall" });
            }
            if (t === "done" || t === "error") {
                return withActivity(facts, { stream: "idle" });
            }
            return facts;
        }
        case "message_end":
            if (event.message.role === "assistant") {
                return withActivity(facts, { stream: "idle" });
            }
            return facts;

        case "tool_execution_start": {
            const callId = event.toolCallId || event.toolName;
            const tools = facts.activity.tools.filter((t) => t.callId !== callId);
            tools.push({ callId, name: event.toolName, commands: [] });
            return withActivity(facts, { tools, stream: "idle" });
        }
        case "tool_execution_end": {
            const callId = event.toolCallId || event.toolName;
            return withActivity(facts, {
                tools: facts.activity.tools.filter((t) => t.callId !== callId),
            });
        }

        case "compaction_start":
            return withActivity(facts, { compaction: "compacting" });
        case "compaction_end":
            return withActivity(facts, { compaction: "idle" });

        case "auto_retry_start":
            return withActivity(facts, {
                retry: {
                    kind: "agent",
                    attempt: numOrNull(event.attempt) ?? 0,
                    maxAttempts: numOrNull(event.maxAttempts),
                    error: typeof event.errorMessage === "string" ? event.errorMessage : null,
                },
            });
        case "auto_retry_end":
            return withActivity(facts, { retry: { kind: "idle" } });
        case "summarization_retry_scheduled":
            return withActivity(facts, {
                retry: {
                    kind: "summarizing",
                    attempt: numOrNull(event.attempt),
                    maxAttempts: numOrNull(event.maxAttempts),
                    error: typeof event.errorMessage === "string" ? event.errorMessage : null,
                },
            });
        case "summarization_retry_attempt_start": {
            const cur = facts.activity.retry;
            const base = cur.kind === "summarizing"
                ? cur
                : { kind: "summarizing" as const, attempt: null, maxAttempts: null, error: null };
            return withActivity(facts, { retry: base });
        }
        case "summarization_retry_finished":
            return withActivity(facts, { retry: { kind: "idle" } });

        case "queue_update":
            return withActivity(facts, {
                queue: {
                    steering: Array.isArray(event.steering) ? event.steering.length : 0,
                    followUp: Array.isArray(event.followUp) ? event.followUp.length : 0,
                },
            });

        default:
            return facts;
    }
}

/** 工具命令摘要截断：最多展示 3 个命令 / 32 字符，其余省略（完整内容放 title） */
const TOOL_COMMAND_MAX_COUNT = 3;
const TOOL_COMMAND_MAX_CHARS = 32;

function summarizeCommands(commands: readonly string[]): string {
    const unique = [...new Set(commands.map((c) => c.trim()).filter(Boolean))];
    if (!unique.length) return "";
    const shown = unique.slice(0, TOOL_COMMAND_MAX_COUNT);
    let text = shown.join(", ");
    const rest = unique.length - shown.length;
    if (rest > 0) text += ` +${rest}`;
    if (text.length > TOOL_COMMAND_MAX_CHARS) {
        text = text.slice(0, TOOL_COMMAND_MAX_CHARS - 1) + "…";
    }
    return text;
}

function badge(key: string, label: string, tone: PiStateBadge["tone"], title: string): PiStateBadge {
    return { key, label, tone, title };
}

/** facts → 顶栏显示的状态文本项列表（永远至少一项） */
export function derivePiStateBadges(facts: PiStateFacts): PiStateBadge[] {
    const p = facts.process;
    if (p.kind === "stopped") {
        return [badge("stopped", "未启动", "muted", "pi 未启动（等待用户操作后冷启动）")];
    }
    if (p.kind === "starting") {
        return [badge("starting", "启动中", "busy", "pi 正在启动…")];
    }
    if (p.kind === "exited") {
        return [
            badge(
                "exited",
                "已退出",
                "error",
                `pi 进程已退出（code=${p.code ?? "null"} signal=${p.signal ?? "null"}）`,
            ),
        ];
    }
    if (p.kind === "failed") {
        return [badge("failed", "启动失败", "error", `pi 启动失败：${p.error}`)];
    }

    const a = facts.activity;
    const out: PiStateBadge[] = [];
    if (a.agent === "running") {
        out.push(badge("agent", "工作中", "busy", "pi 正在处理当前任务"));
    }
    if (a.stream === "thinking") {
        out.push(badge("stream", "思考中", "busy", "模型正在思考"));
    } else if (a.stream === "text") {
        out.push(badge("stream", "输出中", "busy", "模型正在输出文本"));
    } else if (a.stream === "toolcall") {
        out.push(badge("stream", "生成参数", "busy", "模型正在生成工具调用参数"));
    }
    for (const tool of a.tools) {
        const name = tool.name || "工具";
        const cmds = summarizeCommands(tool.commands);
        const label = cmds ? `工具 ${name}: ${cmds}` : `工具 ${name}`;
        const fullCmds = tool.commands.length ? ` · 命令：${tool.commands.join(", ")}` : "";
        out.push(badge(`tool:${tool.callId}`, label, "busy", `正在执行工具：${name}${fullCmds}`));
    }
    if (a.compaction === "compacting") {
        out.push(badge("compaction", "压缩中", "warn", "正在压缩上下文"));
    }
    if (a.retry.kind === "agent") {
        const label = a.retry.maxAttempts
            ? `重试 ${a.retry.attempt}/${a.retry.maxAttempts}`
            : `重试中${a.retry.attempt ? ` ${a.retry.attempt}` : ""}`;
        out.push(badge("retry:agent", label, "warn", a.retry.error ? `自动重试：${a.retry.error}` : "自动重试中"));
    } else if (a.retry.kind === "summarizing") {
        const label = a.retry.attempt && a.retry.maxAttempts
            ? `摘要重试 ${a.retry.attempt}/${a.retry.maxAttempts}`
            : "摘要重试";
        out.push(
            badge(
                "retry:summarizing",
                label,
                "warn",
                a.retry.error ? `摘要重试：${a.retry.error}` : "摘要重试中",
            ),
        );
    }
    if (a.queue.steering > 0) {
        out.push(badge("queue:steering", `插话 ${a.queue.steering}`, "muted", `队列中有 ${a.queue.steering} 条插话`));
    }
    if (a.queue.followUp > 0) {
        out.push(badge("queue:followUp", `排队 ${a.queue.followUp}`, "muted", `队列中有 ${a.queue.followUp} 条跟进`));
    }
    if (!out.length) {
        out.push(badge("ready", "就绪", "ok", "pi 已就绪，空闲"));
    }
    return out;
}
