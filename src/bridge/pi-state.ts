/**
 * pi-state - pi 当前状态的纯归约与展示派生
 *
 * 顶栏只展示[最近一个事件]：每个事件更新 lastEvent，下一个事件把它抢走；
 * 进程生命周期（未启动/启动中/已退出/启动失败）与等待交互优先覆盖。
 */
import type { PiAllEvent } from "../../pub-type/pi-event.js";
import type {
    PiActivityFacts,
    PiInteractionFact,
    PiRetryState,
    PiStateBadge,
    PiStateFacts,
} from "../../pub-type/backend-chat-msg/pi-status.js";
import { badge } from "./pi-state-badge.js";
import { toolEventBadge } from "./pi-state-tools.js";

export { derivePiStateBadges } from "./pi-state-derive.js";
export { toolEventBadge, updateToolCommands } from "./pi-state-tools.js";

export function emptyPiActivity(): PiActivityFacts {
    return {
        agent: "idle",
        stream: "idle",
        streamTool: null,
        compaction: "idle",
        retry: { kind: "idle" },
        tools: [],
        queue: { steering: 0, followUp: 0 },
        interaction: null,
        lastEvent: null,
    };
}

export function initialPiStateFacts(): PiStateFacts {
    return { process: { kind: "stopped" }, activity: emptyPiActivity() };
}

function withActivity(facts: PiStateFacts, patch: Partial<PiActivityFacts>): PiStateFacts {
    return { ...facts, activity: { ...facts.activity, ...patch } };
}

function resetProcess(facts: PiStateFacts, process: PiStateFacts["process"]): PiStateFacts {
    return { ...facts, process, activity: emptyPiActivity() };
}

function numOrNull(v: unknown): number | null {
    return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function stringField(obj: unknown, key: string): string {
    if (!obj || typeof obj !== "object") return "";
    const v = Object.getOwnPropertyDescriptor(obj, key)?.value;
    return typeof v === "string" ? v : "";
}

/** 宿主交互队列变化 → 更新等待交互事实（传 null 表示已答复/取消） */
export function setPendingInteraction(
    facts: PiStateFacts,
    pending: PiInteractionFact | null,
): PiStateFacts {
    return withActivity(facts, { interaction: pending });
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

        case "turn_start":
            return withActivity(facts, {
                lastEvent: badge("turn:start", "开始新一轮", "busy", "开始新一轮处理"),
            });
        case "turn_end":
            return withActivity(facts, {
                lastEvent: badge("turn:end", "本轮结束", "muted", "本轮处理结束"),
            });
        case "agent_start":
            return withActivity(facts, {
                agent: "running",
                stream: "idle",
                streamTool: null,
                lastEvent: badge("agent", "工作中", "busy", "pi 正在处理当前任务"),
            });
        case "agent_settled": {
            const next = emptyPiActivity();
            next.queue = facts.activity.queue;
            next.interaction = facts.activity.interaction;
            return { ...facts, activity: next };
        }
        case "message_start": {
            const role = stringField(event.message, "role");
            if (role === "user") {
                return withActivity(facts, {
                    lastEvent: badge("message:user", "收到消息", "busy", "收到用户消息"),
                });
            }
            if (role === "assistant") {
                return withActivity(facts, {
                    lastEvent: badge("message:assistant", "开始回答", "busy", "模型开始回答"),
                });
            }
            if (role === "toolResult") {
                return withActivity(facts, {
                    lastEvent: badge("message:toolResult", "收到工具结果", "busy", "收到工具结果"),
                });
            }
            return facts;
        }
        case "message_update": {
            const t = event.assistantMessageEvent.type;
            if (t === "thinking_start" || t === "thinking_delta" || t === "thinking_end") {
                return withActivity(facts, {
                    stream: "thinking",
                    streamTool: null,
                    lastEvent: badge("stream", "工作中 · 思考", "busy", "模型正在思考"),
                });
            }
            if (t === "text_start" || t === "text_delta" || t === "text_end") {
                return withActivity(facts, {
                    stream: "text",
                    streamTool: null,
                    lastEvent: badge("stream", "工作中 · 输出", "busy", "模型正在输出文本"),
                });
            }
            if (t === "toolcall_start" || t === "toolcall_delta" || t === "toolcall_end") {
                const fromEvent = stringField(event.assistantMessageEvent, "toolName");
                const toolName = fromEvent || facts.activity.streamTool;
                const label = toolName ? `工作中 · 生成参数 ${toolName}` : "工作中 · 生成参数";
                return withActivity(facts, {
                    stream: "toolcall",
                    streamTool: toolName,
                    lastEvent: badge(
                        "stream",
                        label,
                        "busy",
                        toolName ? `模型正在生成工具调用参数：${toolName}` : "模型正在生成工具调用参数",
                    ),
                });
            }
            if (t === "error") {
                return withActivity(facts, {
                    stream: "idle",
                    streamTool: null,
                    lastEvent: badge("stream:error", "生成出错", "error", "模型生成出现错误"),
                });
            }
            if (t === "done") {
                return withActivity(facts, { stream: "idle", streamTool: null });
            }
            return facts;
        }
        case "message_end": {
            const role = stringField(event.message, "role");
            if (role === "assistant") {
                const sr = stringField(event.message, "stopReason");
                if (sr === "aborted") {
                    return withActivity(facts, {
                        stream: "idle",
                        streamTool: null,
                        lastEvent: badge("message:done", "回答已中断", "warn", "回答被中断"),
                    });
                }
                if (sr === "error") {
                    return withActivity(facts, {
                        stream: "idle",
                        streamTool: null,
                        lastEvent: badge("message:done", "回答失败", "error", "回答失败"),
                    });
                }
                if (sr === "length") {
                    return withActivity(facts, {
                        stream: "idle",
                        streamTool: null,
                        lastEvent: badge("message:done", "回答已截断", "warn", "回答达到长度上限被截断"),
                    });
                }
                return withActivity(facts, {
                    stream: "idle",
                    streamTool: null,
                    lastEvent: badge("message:done", "回答完成", "ok", "回答完成"),
                });
            }
            if (role === "toolResult") {
                return withActivity(facts, {
                    lastEvent: badge("message:toolResult", "收到工具结果", "busy", "收到工具结果"),
                });
            }
            return facts;
        }
        case "tool_execution_start": {
            const callId = event.toolCallId || event.toolName;
            const tools = facts.activity.tools.filter((t) => t.callId !== callId);
            tools.push({ callId, name: event.toolName, commands: [] });
            return withActivity(facts, {
                tools,
                stream: "idle",
                streamTool: null,
                lastEvent: toolEventBadge(callId, event.toolName, []),
            });
        }
        case "tool_execution_end": {
            const callId = event.toolCallId || event.toolName;
            const tools = facts.activity.tools.filter((t) => t.callId !== callId);
            const name = event.toolName || "工具";
            const failed = event.isError === true;
            return withActivity(facts, {
                tools,
                lastEvent: badge(
                    `tool:end:${callId}`,
                    `工具 ${name} ${failed ? "失败" : "完成"}`,
                    failed ? "error" : "ok",
                    failed ? `工具执行失败：${name}` : `工具执行完成：${name}`,
                ),
            });
        }

        case "compaction_start":
            return withActivity(facts, {
                compaction: "compacting",
                lastEvent: badge("compaction", "压缩中", "warn", "正在压缩上下文"),
            });
        case "compaction_end": {
            const err = stringField(event, "errorMessage");
            const aborted = event.aborted === true;
            const lastEvent = aborted
                ? badge("compaction:end", "压缩已中断", "warn", "压缩被中断")
                : err
                  ? badge("compaction:end", "压缩失败", "error", `压缩失败：${err}`)
                  : badge("compaction:end", "压缩完成", "ok", "压缩上下文完成");
            return withActivity(facts, { compaction: "idle", lastEvent });
        }

        case "auto_retry_start":
            return withActivity(facts, {
                retry: {
                    kind: "agent",
                    attempt: numOrNull(event.attempt) ?? 0,
                    maxAttempts: numOrNull(event.maxAttempts),
                    error: stringField(event, "errorMessage") || null,
                },
                lastEvent: retryBadge("agent", {
                    kind: "agent",
                    attempt: numOrNull(event.attempt) ?? 0,
                    maxAttempts: numOrNull(event.maxAttempts),
                    error: stringField(event, "errorMessage") || null,
                }),
            });
        case "auto_retry_end": {
            const ok = event.success === true;
            const finalError = stringField(event, "finalError");
            return withActivity(facts, {
                retry: { kind: "idle" },
                lastEvent: ok
                    ? badge("retry:end", "重试成功", "ok", "自动重试成功")
                    : badge("retry:end", "重试失败", "error", finalError ? `重试失败：${finalError}` : "自动重试失败"),
            });
        }
        case "summarization_retry_scheduled": {
            const retry: PiRetryState = {
                kind: "summarizing",
                attempt: numOrNull(event.attempt),
                maxAttempts: numOrNull(event.maxAttempts),
                error: stringField(event, "errorMessage") || null,
            };
            return withActivity(facts, { retry, lastEvent: retryBadge("summarizing", retry) });
        }
        case "summarization_retry_attempt_start": {
            const cur = facts.activity.retry;
            const retry: PiRetryState =
                cur.kind === "summarizing"
                    ? cur
                    : { kind: "summarizing", attempt: null, maxAttempts: null, error: null };
            return withActivity(facts, { retry, lastEvent: retryBadge("summarizing", retry) });
        }
        case "summarization_retry_finished":
            return withActivity(facts, {
                retry: { kind: "idle" },
                lastEvent: badge("retry:summarizing:end", "摘要重试完成", "ok", "摘要重试结束"),
            });

        case "queue_update": {
            const steering = Array.isArray(event.steering) ? event.steering.length : 0;
            const followUp = Array.isArray(event.followUp) ? event.followUp.length : 0;
            const lastEvent =
                steering > 0 || followUp > 0
                    ? badge(
                          "queue",
                          [steering > 0 ? `插话 ${steering}` : "", followUp > 0 ? `排队 ${followUp}` : ""]
                              .filter(Boolean)
                              .join(" · "),
                          "muted",
                          `队列：插话 ${steering} 条，跟进 ${followUp} 条`,
                      )
                    : null;
            return withActivity(facts, { queue: { steering, followUp }, lastEvent });
        }

        case "extension_ui_request": {
            if (event.method === "notify") {
                const message = stringField(event, "message");
                return withActivity(facts, {
                    lastEvent: badge(
                        "extension:notify",
                        "收到通知",
                        "muted",
                        message || "扩展发送了一条通知",
                    ),
                });
            }
            if (event.method === "setStatus") return facts;
            const title = stringField(event, "title");
            const interaction: PiInteractionFact = { method: event.method, title, source: "pi" };
            return withActivity(facts, { interaction });
        }

        case "session_info_changed": {
            const name = stringField(event, "name");
            return withActivity(facts, {
                lastEvent: badge(
                    "session:info",
                    name ? `会话：${name}` : "会话改名",
                    "muted",
                    name ? `会话名称：${name}` : "会话名称已更新",
                ),
            });
        }
        case "thinking_level_changed": {
            const level = stringField(event, "level");
            return withActivity(facts, {
                lastEvent: badge(
                    "thinking:level",
                    level ? `思考等级：${level}` : "思考等级已切换",
                    "muted",
                    level ? `思考等级：${level}` : "思考等级已切换",
                ),
            });
        }
        case "entry_appended": {
            const entryType = stringField(event.entry, "type");
            if (entryType === "branch_summary") {
                return withActivity(facts, {
                    lastEvent: badge("branch:summary", "分支摘要已生成", "muted", "分支摘要条目已写入"),
                });
            }
            return facts;
        }

        default:
            return facts;
    }
}

function retryBadge(
    kind: "agent" | "summarizing",
    retry: Extract<PiRetryState, { kind: "agent" | "summarizing" }>,
): PiStateBadge {
    if (kind === "agent") {
        const label = retry.maxAttempts
            ? `重试 ${retry.attempt}/${retry.maxAttempts}`
            : `重试中${retry.attempt ? ` ${retry.attempt}` : ""}`;
        return badge(`${kind}:retry`, label, "warn", retry.error ? `自动重试：${retry.error}` : "自动重试中");
    }
    const label =
        retry.attempt && retry.maxAttempts
            ? `摘要重试 ${retry.attempt}/${retry.maxAttempts}`
            : "摘要重试";
    return badge("retry:summarizing", label, "warn", retry.error ? `摘要重试：${retry.error}` : "摘要重试中");
}
