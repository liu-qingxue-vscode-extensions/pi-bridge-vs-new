/**
 * format-backend - 后端 → 前端的[聊天渲染]翻译层
 *
 * [它在数据流里的位置]
 *   pi 事件 → main.ts 扇出 →
 *       ├─ DebugPanel.log(原始数据)          ← 诊断用,不经过本层
 *       └─ toChatPatch(翻译) → ChatState      ← 本层在这
 *
 * [设计:表驱动]
 * 每“消灭”一个 pi 事件,就在 formatMap 里加一条翻译规则.
 * 不在表里的事件 → 返回 undefined(表示“与聊天渲染无关”,直接忽略).
 *
 * [与 format-frontend 的不对称(故意的)]
 * - 后端 → 前端(本层):不认识 = 不关心 → 忽略(数据是 pi 给的,不会丢)
 * - 前端 → 后端(format-frontend):不认识 = 危险 → 抛错(别给 pi 发非法命令)
 */
import type { PiAllEvent } from "../types/pi-type.js";
import type { ChatPatch as CustomChatPatch } from "../types/back-type.js";
import type { BackMsg, ChatPatch, PatchOf, BackendMessage, NoticeLevel } from "../types/back-type.js";
import type { Usage } from "../types/back-type.js";
// B39 诊断用(宿主侧 logger 依赖 vscode ⇒ 不能进 webview 包 这里只在宿主用)
import { createVSLogger } from "../logger.js";
import { readToolResultMessage } from "./tool-facts.js";
import { parseSystemContext } from "./system-context.js";

const log = createVSLogger("fmt-b")

/** 通知 id 序号(notice 的 id/time 由产生方给齐, ChatState 只收纳) */
let noticeSeq = 1;

/** 统一生成一条 notice patch（id 独立递增） */
export function createNoticePatch(
    text: string,
    level: NoticeLevel = "info",
): ChatPatch {
    return {
        kind: "notice",
        uiNotice: { id: noticeSeq++, text, level, time: Date.now() },
    };
}

/**
 * 流式工具参数期间 contentIndex → toolCallId 的映射
 *   toolcall_delta / toolcall_end 的 RPC 事件可能不带 id；但同一 assistant 消息里
 *   可能并行多个 tool call（start1, deltas1, start2, deltas2, end1, end2），
 *   ⇒ 必须按 contentIndex 对上各自的气泡，不能依赖"当前 ui.bubble"
 */
const streamToolIds = new Map<number, string>();

/**
 * 统一入口:后端对象 → 聊天渲染指令
 * 找不到处理器 → false(表示“这个事件与聊天渲染无关”)
 */
export function toChatPatch(piEvent: PiAllEvent, post: (msg: BackendMessage) => void): void {
    const patchPost = (msg: ChatPatch): void => {
        const m: BackendMessage = {
            kind: "patch",
            payload: msg
        }
        post(m)
    }
    switch (piEvent.type) {
        // 消息开始 → 新建气泡 / 填回工具结果
        // (视觉上它们要拼成一个“工具气泡”)
        case "message_start": {
            const message = piEvent.message;
            const role = message.role;
            // user / assistant:建气泡(内容在 message.content 里)
            if (role === "user" || role === "assistant") {
                if (role === "assistant") streamToolIds.clear();
                patchPost({ kind: "startBubble", role, text: extractText(message.content) });
                break
            }
            // 扩展注入的自定义消息(如切换模式/目录范围提示)
            if (role === "custom") {
                const m = message as {
                    customType?: unknown;
                    content?: unknown;
                    display?: unknown;
                    timestamp?: unknown;
                    details?: unknown;
                };
                const p = customMessagePatch({
                    customType: typeof m.customType === "string" ? m.customType : "custom",
                    content: m.content,
                    display: m.display !== false,
                    timestamp:
                        typeof m.timestamp === "number" || typeof m.timestamp === "string"
                            ? m.timestamp
                            : undefined,
                    details: m.details,
                });
                if (p) patchPost(p);
                break;
            }
            // 系统上下文消息（初始系统提示 / 后续工具与规则更新）：透明化渲染成系统气泡
            if (role === "system") {
                const systemData = parseSystemContext(message);
                if (systemData) patchPost({ kind: "systemBubble", systemData });
                break;
            }
            // toolResult:不建气泡,而是按 toolCallId 填回对应的工具块
            if (role === "toolResult") {
                // B40:字段提取收敛到 tool-facts(以前这里手写 ⇒ B39 漏了 details)
                const f = readToolResultMessage(message);
                if (!f.callId) break;
                log.debug(
                    `toolResult(message_start) 键=[${Object.keys(message ?? {}).join(",")}] ` +
                    `details=${f.details ? "有" : "无"}`,
                );
                patchPost({
                    kind: "toolResult",
                    callId: f.callId,
                    args: {
                        resultParts: f.parts, // 原样传 → 前端按 type 分发(text / image / 兜底)
                        resultIsError: f.isError,
                        details: f.details,
                    }
                });
                break;
            }
            break;
        }

        case "message_update": {
            /** 流式更新 → 增量 / 工具块生命周期 */
            const ev = piEvent.assistantMessageEvent;
            const type = ev.type;

            // ===== 三个增量包(带 delta) ===========
            if (type === "text_delta") {
                patchPost({ kind: "append", block: "text", text: ev.delta })
            };
            if (type === "thinking_delta") {
                patchPost({ kind: "append", block: "thinking", text: ev.delta })
            }
            if (type === "toolcall_delta") {
                const callId =
                    typeof ev.contentIndex === "number" ? (streamToolIds.get(ev.contentIndex) ?? "") : "";
                patchPost({ kind: "toolArgs", callId, text: ev.delta })
            }

            //  工具调用边界(RPC 模式下 toolcall_start 带 id + toolName)
            if (type === "toolcall_start") {
                if (typeof ev.contentIndex === "number" && typeof ev.id === "string") {
                    streamToolIds.set(ev.contentIndex, ev.id);
                }
                patchPost({ kind: "toolStart", name: ev.toolName, callId: ev.id })
            }
            // 参数拼完:直接取[解析好的对象](toolCall.arguments),交给前端渲染
            //   ⚠️ ChatPatch 的 toolEnd.args 是 ToolData 形状 { args?: 实际参数对象 }
            //   直接塞 arguments 会让前端 data.args 永远 undefined
            //     (后果:bash 的终端命令行渲染不触发, 留下一坨流式原始 JSON)
            if (type === "toolcall_end") {
                const tc = ev.toolCall;
                const tcId = typeof tc?.id === "string" ? tc.id : "";
                const callId =
                    tcId ||
                    (typeof ev.contentIndex === "number" ? (streamToolIds.get(ev.contentIndex) ?? "") : "");
                if (typeof ev.contentIndex === "number") streamToolIds.delete(ev.contentIndex);
                patchPost({ kind: "toolEnd", callId, args: { args: tc?.arguments } })
            }

            // 思考边界(前端用它计时:正在思考... → 已思考(用时 X 秒))
            if (type === "thinking_start") {
                patchPost({ kind: "thinkStart" })
            }
            if (type === "thinking_end") {
                patchPost({ kind: "thinkEnd" })
            }
            break; // 其余边界包(*_start / *_end)暂不处理
        }

        case "tool_execution_start": {
            /**
             * 工具[执行]阶段(工具真正跑起来的这段时间)
             *
             * 为什么单独处理?
             *   toolcall_*  = LLM 生成参数(流式 JSON)
             *   tool_execution_* = pi 真正执行工具 ← 原本完全没渲染 → 界面这段是黑的
             *   toolResult  = 最终结果
             *
             * tool_execution_update.partialResult 是[累积全文](实测 不是增量)
             *   → 前端每次[替换]而不是追加
             */
            patchPost({
                kind: "toolExecStart",
                callId: piEvent.toolCallId,
                // args: { toolName: ev.toolName },
            });
            break
        }
        case "tool_execution_update": {
            patchPost({
                kind: "toolExecUpdate",
                callId: piEvent.toolCallId,
                // 结构与 toolResult.message.content [完全同构]→ 渲染层可复用
                args: { partialParts: piEvent.partialResult.content },
            });
            break
        }
        case "tool_execution_end": {
            // B40:同上,走统一读取器(这里没有 content 渲染用 toolResult 消息那份)
            const f = (piEvent);
            patchPost({
                kind: "toolExecEnd",
                callId: f.toolCallId,
                args: {
                    resultIsError: f.isError,
                    details: f.result.details,
                }
            })
            break
        }

        /** 消息结束 → 封口气泡(工具结果不需要,它已在 message_start 填回去了) */
        case "message_end": {
            const m = piEvent.message;
            const role = m.role;
            if (role !== "user" && role !== "assistant") return;
            // 只把[用户需要知道的]异常带出来:length(截断)/ aborted(中断)
            // [不带 error] pi 自动重试时每次失败尝试都会发 message_end(error) 且内容为空,
            //   那些中间产物的错误由 auto_retry 气泡呈现
            if (role === "assistant") {
                const sr = m.stopReason;
                const durationMs = Object.getOwnPropertyDescriptor(m, "durationMs")?.value;
                patchPost({
                    kind: "endBubble",
                    stopReason: sr === "length" || sr === "aborted" ? sr : null,
                    // token 用量 + 模型名(顶部状态栏的数据源)
                    usage: m.usage ?? null,
                    model: m.model ?? null,
                    ...(typeof durationMs === "number" ? { durationMs } : {}),
                });
            } else {
                // 用户消息: 只需封口
                patchPost({ kind: "endBubble", stopReason: null, usage: null, model: null });
            }
            break;
        }

        /**
         * 任务级状态(驱动状态条 + 发送按钮形态)
         * - agent_start:任务开始(用户发消息后)→ working
         * - agent_settled:彻底空闲(重试/队列都空了)→ idle
         * (agent_end 不单独处理:它后面几乎总跟 settled)
         */
        case "agent_start": {
            post({ kind: "agentState", payload: "working" })
            break
        }
        case "agent_settled": {
            post({ kind: "agentState", payload: "idle" })
            break
        }

        /**
         * 压缩上下文(B22)
         *
         * [实测字段]
         *   compaction_start: { reason: "manual" | "threshold" | "overflow" }
         *   compaction_end:   { reason, result: CompactionResult | undefined,
         *                       aborted, willRetry, errorMessage? }
         *   CompactionResult: { summary, firstKeptEntryId, tokensBefore, estimatedTokensAfter?, usage? }
         *
         * [三种 reason 的含义]见 webview/compact.ts 顶部注释
         *
         * 和重连提示一样[不进快照](它不是历史消息 )
         */
        case "compaction_start": {
            patchPost({
                kind: "compactionStart",
                payload: {
                    reason: piEvent.reason,
                }
            })
            break
        }
        case "compaction_end": {
            patchPost({
                kind: "compactionEnd",
                payload: {
                    reason: piEvent.reason,
                    aborted: piEvent.aborted,
                    willRetry: piEvent.willRetry,
                    errorMessage: piEvent.errorMessage,
                    tokensBefore: piEvent.result?.tokensBefore,
                    tokensAfter: piEvent.result?.estimatedTokensAfter,
                }
            });
            break

        }

        /**
         * 队列变化(B20)- 实现“插话”必需的
         *
         * [为什么要它?]
         *   1. 用户回车时 agent 在跑 → 后端自动改用 steer (不发 prompt )
         *   2. 消息先[入队]→ 等当前 turn 的工具跑完才[真正投递]
         *   3. 前端要知道“还没进去”→ 得看 steering 数组
         *      · 我的文本[在 steering 里]= 还在排队
         *      · [不在里面了]         = 已被 AI 吃进去
         *
         * [实测字段]
         *   queue_update: { steering: string[], followUp: string[] }
         *   (入队,出队各一次 实测都是这个形状 )
         *
         * followUp 我们不做(用户:“追问没必要”)→ 字段还是照传
         *   以后想用不用改后端
         */
        case "queue_update": {
            post({
                kind: "queueUpdate",
                payload: {
                    // 官方 JsonAgentSessionEvent 的联合体里[尚未收录 queue_update]
                    //   (types 滞后于实际协议 实测确实会发 )
                    //   → 这里做一次显式收窄 不用 as any 敷衍整个对象
                    steering: [...piEvent.steering],
                    followUp: [...piEvent.followUp],
                }
            })
            break
        }

        /**
         * 自动重连(断网 / 连接中断时 pi 自己发起)
         *
         * [为什么单独做?]
         *   它[不进会话文件]→ webview 重建后自然消失 语义天然对齐
         *   在此之前它是全黑箱 :连接断了重试中,界面一动不动
         *
         * [实测字段(真实抓包 2025)]
         *   auto_retry_start: { attempt, maxAttempts, delayMs, errorMessage }
         *   auto_retry_end:   { success, attempt, finalError }
         */
        case "auto_retry_start": {
            patchPost({
                kind: "retryNotice",
                retryPatch: {
                    attempt: piEvent.attempt,
                    maxAttempts: piEvent.maxAttempts,
                    delayMs: piEvent.delayMs,
                    message: piEvent.errorMessage,
                }
            })
            break
        }
        case "auto_retry_end": {
            patchPost({
                kind: "retryNotice",
                retryPatch: {
                    attempt: piEvent.attempt,
                    message: piEvent.finalError,
                    final: true,
                    success: piEvent.success,
                }
            })
            break;
        }

        /**
         * pi 扩展的 UI 请求 → 通知列
         *
         * 实测只有两种 method:
         *   notify    : { message, notifyType }  ← 有正文 进通知列表
         *   setStatus : { statusKey, statusText } ← 建状态条, 不做渲染
         * (需要[回复]的 select / confirm / input / editor 走交互面板, 不进 ChatPatch)
         */
        case "extension_ui_request": {
            if (piEvent.method === "setStatus") {
                const keyRaw = Object.getOwnPropertyDescriptor(piEvent, "statusKey")?.value;
                const key = typeof keyRaw === "string" ? keyRaw.trim() : "";
                if (!key) return;
                const textRaw = Object.getOwnPropertyDescriptor(piEvent, "statusText")?.value;
                // undefined / null / 空串（ST 也会走这里）= 清空该状态
                const text = typeof textRaw === "string" && textRaw.length > 0 ? textRaw : null;
                patchPost({ kind: "extStatus", key, text });
                return;
            }
            if (piEvent.method !== "notify") return;
            const text = piEvent.message.trim();
            if (!text) return;
            const t = piEvent.notifyType;
            const level: NoticeLevel = t === "error" ? "error" : t === "warning" ? "warn" : "info";
            patchPost({
                kind: "notice",
                uiNotice: { id: noticeSeq++, text, level, time: Date.now() },
            });
            break;
        }

        /**
         * pi RPC 命令应答 → 成功不渲染；失败渲染成一条 error 通知
         *   { type: "response", command, success: false, error }
         */
        case "response": {
            if (piEvent.success !== false) break;
            const command = piEvent.command.trim() || "unknown";
            const error = piEvent.error.trim();
            patchPost({
                kind: "notice",
                uiNotice: {
                    id: noticeSeq++,
                    text: error ? `命令 ${command} 失败：${error}` : `命令 ${command} 失败`,
                    level: "error",
                    time: Date.now(),
                },
            });
            break;
        }

        /**
         * pi 进程 stderr → 通知(warn 级)
         *
         * [为何归为 warn 而不是 error?] stderr 里啥都有(诊断信息也会走它),
         * 一律当 error 会干扰判断。
         * 一个 chunk 可能有多行 → 按行拆开各发一条
         */
        case "stderr": {
            for (const raw of piEvent.text.split("\n")) {
                const text = raw.trim();
                if (!text) continue;
                patchPost({
                    kind: "notice",
                    uiNotice: { id: noticeSeq++, text, level: "warn", time: Date.now() },
                });
            }
            break;
        }
    }
}

/**
 * 从 message.content 里提取纯文本
 *
 * content 有两种形态(由导出数据实测):
 *   - 字符串:"hello"
 *   - 块数组:[{ type: "text", text: "..." }, { type: "image", ... }, ...]
 * 我们只取 text 块,其余(图片等)暂不处理.
 */
/**
 * 自定义消息(custom_message / message role=custom) → customBubble patch
 *   实时(role=custom)与落盘(entry_appended / 文件)两条路共用同一套字段读取
 *   display=false 的只是上下文注入, pi TUI 也不显示 → 返回 null
 */
export function customMessagePatch(input: {
    customType: string;
    content: unknown;
    display: boolean;
    timestamp?: string | number;
    details?: unknown;
}): CustomChatPatch | null {
    if (input.display === false) return null;
    const text = extractText(input.content);
    if (!text.trim()) return null;
    const time =
        typeof input.timestamp === "number"
            ? new Date(input.timestamp).toISOString()
            : typeof input.timestamp === "string"
              ? input.timestamp
              : undefined;
    return {
        kind: "customBubble",
        customData: {
            customType: input.customType || "custom",
            text,
            time,
            ...(input.details !== undefined ? { customDetails: input.details } : {}),
        },
    };
}

export function extractText(content: unknown): string {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content
        .filter(
            (b): b is { type: string; text?: string } =>
                !!b && typeof b === "object" && (b as { type?: unknown }).type === "text",
        )
        .map((b) => b.text ?? "")
        .join("");
}