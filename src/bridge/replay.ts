/**
 * replay - 把[已存在的会话消息]重放成气泡
 *
 * [用在哪?]
 *   切换会话(switch_session)之后 → 界面是空的
 *   要能看到那个会话的旧对话 → 就得把历史消息渲染出来
 *
 * [关键洞察:结构是同构的]
 *   pi 的 get_messages 返回的 message,和我们[在事件流里消费的]结构一致
 *     role              → user / assistant / toolResult
 *     content[]         → { type: "text" | "thinking" | "toolCall" | "image" }
 *     toolCallId/isError → 工具结果
 *   → 所以不用新写一套渲染,直接把每条 message[拆成 ChatPatch]喂给 ChatState
 *     它怎么处理流式的,就怎么处理历史的 (同一套气泡逻辑 )
 *
 * [类型] 产出就是 pub-type 的 ChatPatch(不另写一份)
 *
 * [B45 完整历史面板的 compactedMark / raw 模式] 还没接(等 ⑧),这里不产出
 */
import type { ChatPatch } from "../../pub-type/backend-chat-msg/patch.js";
import type { Usage } from "../../pub-type/backend-chat-msg/snapshot.js";
import { readToolResultMessage } from "./tool-facts.js";
import { parseSystemContext } from "./system-context.js";
import type { ReplayEstimates } from "./replay-estimate.js";

/** pi 消息里的内容块(只声明用到的字段 ) */
interface ContentPart {
    type?: string;
    /** text 块 */
    text?: string;
    /** thinking 块 */
    thinking?: string;
    /** toolCall 块 */
    id?: string;
    name?: string;
    arguments?: unknown;
}

/** B46:压缩条目的内容(会话文件里 type=compaction 见 session-file.ts)*/
export interface CompactionInfo {
    /** 摘要(markdown 源文)*/
    summary: string;
    /** 压缩前的 token 数("Compacted from N tokens" )*/
    tokensBefore?: number;
    /** 压缩发生的时间(ISO 串)*/
    time?: string;
}

export interface ReplayMessage {
    role?: string;
    content?: unknown;
    /** toolResult 用 */
    toolCallId?: string;
    isError?: boolean;
    /** B39:toolResult 顶层的附加信息(edit 的 patch 就这 重放必须带上)*/
    details?: unknown;
    /** assistant 用 */
    stopReason?: string;
    usage?: unknown;
    model?: string;
    provider?: string;
    /** assistant 回答耗时（毫秒） */
    durationMs?: number;
    /** 会话文件条目 id（估算缓存按它 + 块键 + 内容指纹索引） */
    entryId?: string;
    /** B46:压缩条目专用(role="__compaction" 时才有 )*/
    compaction?: CompactionInfo;
    /** 自定义消息(role="custom": pi 扩展 sendMessage 注入) */
    customType?: string;
    display?: boolean;
    timestamp?: string | number;
    /** B45:这条消息[已经被压缩掉了]吗(只有完整历史 raw 模式会填) */
    compacted?: boolean;
}

/** 把 content 切成数组(可能是字符串 也可能是数组 ) */
function partsOf(content: unknown): ContentPart[] {
    if (typeof content === "string") return [{ type: "text", text: content }];
    if (Array.isArray(content)) return content.filter(isContentPart);
    return [];
}

/** 运行时校验: 是对象就当内容块(字段在使用处逐个判类型) */
function isContentPart(v: unknown): v is ContentPart {
    return !!v && typeof v === "object";
}

/** 从 content 里抽纯文本(用户消息用 ) */
function textOf(content: unknown): string {
    return partsOf(content)
        .filter((p) => p.type === "text")
        .map((p) => p.text ?? "")
        .join("");
}

function numField(obj: object, key: string): number | undefined {
    const d = Object.getOwnPropertyDescriptor(obj, key);
    return d && typeof d.value === "number" ? d.value : undefined;
}

function readCost(raw: unknown): Usage["cost"] {
    if (!raw || typeof raw !== "object") return undefined;
    const input = numField(raw, "input");
    const output = numField(raw, "output");
    const cacheRead = numField(raw, "cacheRead");
    const cacheWrite = numField(raw, "cacheWrite");
    const total = numField(raw, "total");
    const totalFromProvider = Object.getOwnPropertyDescriptor(raw, "totalFromProvider")?.value;
    if (
        input === undefined &&
        output === undefined &&
        cacheRead === undefined &&
        cacheWrite === undefined &&
        total === undefined &&
        typeof totalFromProvider !== "boolean"
    ) {
        return undefined;
    }
    return {
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(cacheRead !== undefined ? { cacheRead } : {}),
        ...(cacheWrite !== undefined ? { cacheWrite } : {}),
        ...(total !== undefined ? { total } : {}),
        ...(typeof totalFromProvider === "boolean" ? { totalFromProvider } : {}),
    };
}

/** 会话文件里的 usage(unknown 边界)→ pub-type 的 Usage(取不到就是 null) */
function readUsage(raw: unknown): Usage | null {
    if (!raw || typeof raw !== "object") return null;
    const cost = readCost(Object.getOwnPropertyDescriptor(raw, "cost")?.value);
    return {
        input: numField(raw, "input"),
        output: numField(raw, "output"),
        cacheRead: numField(raw, "cacheRead"),
        cacheWrite: numField(raw, "cacheWrite"),
        cacheWrite1h: numField(raw, "cacheWrite1h"),
        reasoning: numField(raw, "reasoning"),
        imageOutput: numField(raw, "imageOutput"),
        totalTokens: numField(raw, "totalTokens"),
        ...(cost ? { cost } : {}),
    };
}

/**
 * 把历史消息列表 → 一串渲染指令(pub-type 的 ChatPatch)
 *
 * [为什么返回指令而不是直接改 ChatState?]
 *   这样本模块[不依赖 ChatState]纯函数 可单测
 *   调用方按顺序 apply 即可
 */
export function messagesToPatches(messages: ReplayMessage[], estimates?: ReplayEstimates): ChatPatch[] {
    const out: ChatPatch[] = [];
    /** 当前是否在"已被压缩"区段(只有 raw 完整历史模式会切换) */
    let compacted = false;

    for (let msgIndex = 0; msgIndex < messages.length; msgIndex++) {
        const msg = messages[msgIndex];
        if (!msg) continue;
        // 完整历史模式: 按消息上的 compacted 标记切换区段(快照渲染据此加紫色标注)
        const want = msg.compacted === true;
        if (want !== compacted) {
            out.push({ kind: "compactedMark", on: want });
            compacted = want;
        }
        const role = msg.role;

        // ── B46:压缩条目 → 一个压缩气泡(不建普通气泡 )──
        if (role === "__compaction") {
            const c = msg.compaction;
            if (c?.summary) {
                out.push({
                    kind: "compactionBubble",
                    compactionData: { summary: c.summary, tokensBefore: c.tokensBefore, time: c.time },
                });
            }
            continue;
        }

        // ── 系统上下文消息(初始系统提示 / 后续工具与规则更新) ──
        if (role === "system") {
            const systemData = parseSystemContext(msg);
            if (systemData) {
                const systemEstimate = estimates ? (estimates.message.get(msgIndex) ?? null) : undefined;
                out.push({
                    kind: "systemBubble",
                    ...(systemEstimate !== undefined ? { estimate: systemEstimate } : {}),
                    systemData,
                });
            }
            continue;
        }

        // ── 自定义消息(扩展注入):display=false 的只在上下文里, 不显示 ──
        if (role === "custom") {
            if (msg.display === false) continue;
            const text = textOf(msg.content);
            if (!text.trim()) continue;
            const customEstimate = estimates ? (estimates.message.get(msgIndex) ?? null) : undefined;
            out.push({
                kind: "customBubble",
                ...(customEstimate !== undefined ? { estimate: customEstimate } : {}),
                customData: {
                    customType: msg.customType ?? "custom",
                    text,
                    time:
                        typeof msg.timestamp === "string"
                            ? msg.timestamp
                            : typeof msg.timestamp === "number"
                              ? new Date(msg.timestamp).toISOString()
                              : undefined,
                    ...(msg.details !== undefined ? { customDetails: msg.details } : {}),
                },
            });
            continue;
        }

        // ── 用户消息:整条 = 一个气泡 ──
        if (role === "user") {
            const userEstimate = estimates ? (estimates.message.get(msgIndex) ?? null) : undefined;
            out.push({
                kind: "startBubble",
                role: "user",
                text: textOf(msg.content),
                ...(userEstimate !== undefined ? { estimate: userEstimate } : {}),
            });
            out.push({ kind: "endBubble", stopReason: null, usage: null, model: null });
            continue;
        }

        // ── 工具结果:不建气泡,按 callId 填回对应的工具块 ──
        if (role === "toolResult") {
            // B40:与 message_start 通道[共用同一个读取器]⇒ 不会再一条通道漏字段
            const f = readToolResultMessage(msg);
            if (!f.callId) continue;
            const resultEstimate = estimates ? (estimates.toolResult.get(f.callId) ?? null) : undefined;
            out.push({
                kind: "toolResult",
                callId: f.callId,
                ...(resultEstimate !== undefined ? { estimate: resultEstimate } : {}),
                args: {
                    resultParts: f.parts,
                    resultIsError: f.isError,
                    details: f.details,
                },
            });
            continue;
        }

        if (role !== "assistant") continue;

        // ── AI 消息:一条 = 一个 assistant 气泡,内部按块追加 ──
        out.push({ kind: "startBubble", role: "assistant", text: "" });

        const partEstimates = estimates?.assistantParts.get(msgIndex);
        const contentParts = partsOf(msg.content);
        for (let p = 0; p < contentParts.length; p++) {
            const part = contentParts[p];
            if (!part) continue;
            const partEstimate = partEstimates ? (partEstimates[p] ?? null) : undefined;
            if (part.type === "text") {
                out.push({
                    kind: "append",
                    block: "text",
                    text: part.text ?? "",
                    ...(partEstimate !== undefined ? { estimate: partEstimate } : {}),
                });
            } else if (part.type === "thinking") {
                out.push({
                    kind: "append",
                    block: "thinking",
                    text: part.thinking ?? "",
                    ...(partEstimate !== undefined ? { estimate: partEstimate } : {}),
                });
            } else if (part.type === "toolCall") {
                // 一次补齐:起工具块 + 参数(历史里参数已经是解析好的对象 )
                const callId = typeof part.id === "string" ? part.id : "";
                if (!callId) continue;
                const toolEstimate = estimates ? (estimates.toolEnd.get(callId) ?? null) : undefined;
                out.push({ kind: "toolStart", name: part.name ?? "tool", callId });
                out.push({
                    kind: "toolEnd",
                    callId,
                    args: { args: part.arguments },
                    ...(toolEstimate !== undefined ? { estimate: toolEstimate } : {}),
                });
            }
            // image 块暂不处理(历史里的图片等真需要再说 )
        }

        // 结束原因:只带[异常](length / aborted)- 和实时流一致
        //   (error 不带:自动重试时 pi 会对每次失败都发 会贴到正常回复底下 )
        const sr = typeof msg.stopReason === "string" ? msg.stopReason : null;
        out.push({
            kind: "endBubble",
            stopReason: sr === "length" || sr === "aborted" ? sr : null,
            usage: readUsage(msg.usage),
            model: typeof msg.model === "string" ? msg.model : null,
            ...(typeof msg.durationMs === "number" ? { durationMs: msg.durationMs } : {}),
        });
    }

    return out;
}
