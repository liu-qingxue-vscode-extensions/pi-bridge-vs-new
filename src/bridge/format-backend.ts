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
import type { stdOutEvent } from "../types/pi-type.js";
import type { ChatPatch } from "../../pub-type/backend-chat-msg/patch.js";
import type { Usage } from "../types/back-type.js";
// B39 诊断用(宿主侧 logger 依赖 vscode ⇒ 不能进 webview 包 这里只在宿主用)
import { createVSLogger } from "../logger.js";
import { readToolExecutionEnd, readToolResultMessage } from "./tool-facts.js";

const log = createVSLogger("fmt-b")

/**
 * 统一入口:后端对象 → 聊天渲染指令
 * 找不到处理器 → undefined(表示“这个事件与聊天渲染无关”)
 */
export function toChatPatch(raw: stdOutEvent, post: (msg: ChatPatch) => void): boolean {
    const type = raw.type;
    switch (type) {
        // 消息开始 → 新建气泡 / 填回工具结果
        // user / assistant:建气泡(内容在 message.content 里)
        // toolResult:不建气泡,而是按 toolCallId 填回对应的工具块
        // (视觉上它们要拼成一个“工具气泡”)
        case "message_start": {
            const message = raw.message;
            const role = message.role;
            if (role === "user" || role === "assistant") {
                post({ kind: "startBubble", role, text: extractText(message.content) });
                return true
            }
            if (role === "toolResult") {
                message
                // B40:字段提取收敛到 tool-facts(以前这里手写 ⇒ B39 漏了 details)
                // const message = readToolResultMessage(message);
                log.debug(
                    `toolResult(message_start) 键=[${Object.keys(message ?? {}).join(",")}] ` +
                    `details=${message.details ? "有" : "无"}`,
                );
                post({
                    kind: "toolResult",
                    callId: message.toolCallId,
                    args: {
                        resultParts: message.content, // 原样传 → 前端按 type 分发(text / image / 兜底)
                        resultIsError: message.isError,
                        details: message.details,
                    }
                });
                return true;
            }
            return undefined;
        }

        case "message_update": {
            /** 流式更新 → 增量 / 工具块生命周期 */
            const ev = (raw as {
                assistantMessageEvent?: { type?: unknown; delta?: unknown; toolName?: unknown };
            }).assistantMessageEvent;
            const type = ev?.type;

            // 增量包(带 delta)
            if (typeof ev?.delta === "string") {
                if (type === "text_delta") return { kind: "append", block: "text", text: ev.delta };
                if (type === "thinking_delta")
                    return { kind: "append", block: "thinking", text: ev.delta };
                if (type === "toolcall_delta") return { kind: "toolArgs", text: ev.delta };
            }

            // 工具调用边界(RPC 模式下 toolcall_start 带 id + toolName)
            const evId = (ev as { id?: unknown } | undefined)?.id;
            if (type === "toolcall_start" && typeof ev?.toolName === "string" && typeof evId === "string") {
                return { kind: "toolStart", name: ev.toolName, callId: evId };
            }
            // 参数拼完:直接取[解析好的对象](toolCall.arguments),交给前端渲染成键值对
            if (type === "toolcall_end") {
                const toolCall = (ev as { toolCall?: { arguments?: unknown } } | undefined)?.toolCall;
                return { kind: "toolEnd", args: toolCall?.arguments };
            }

            // 思考边界(前端用它计时:正在思考... → 已思考(用时 X 秒))
            if (type === "thinking_start") return { kind: "thinkStart" };
            if (type === "thinking_end") return { kind: "thinkEnd" };

            return undefined; // 其余边界包(*_start / *_end)暂不处理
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
            const ev = raw as { toolCallId?: unknown; toolName?: unknown };
            if (typeof ev.toolCallId !== "string") return undefined;
            return {
                kind: "toolExecStart",
                callId: ev.toolCallId,
                name: typeof ev.toolName === "string" ? ev.toolName : "",
            };
        }
        case "tool_execution_update": {
            const ev = raw as { toolCallId?: unknown; partialResult?: { content?: unknown } };
            if (typeof ev.toolCallId !== "string") return undefined;
            return {
                kind: "toolExecUpdate",
                callId: ev.toolCallId,
                // 结构与 toolResult.message.content [完全同构]→ 渲染层可复用
                parts: Array.isArray(ev.partialResult?.content) ? ev.partialResult.content : [],
            };
        }
        case "tool_execution_end": {
            // B40:同上,走统一读取器(这里没有 content 渲染用 toolResult 消息那份)
            const f = readToolExecutionEnd(raw);
            if (!f.callId) return undefined;
            return {
                kind: "toolExecEnd",
                callId: f.callId,
                isError: f.isError,
                details: f.details,
            };
        }

        /** 消息结束 → 封口气泡(工具结果不需要,它已在 message_start 填回去了) */
        case "message_end": {
            const m = (raw as {
                message?: {
                    role?: unknown;
                    stopReason?: unknown;
                    usage?: Usage;
                    model?: unknown;
                };
            }).message;
            const role = m?.role;
            if (role !== "user" && role !== "assistant") return undefined;
            // 只把[用户需要知道的]异常带出来:length(截断)/ aborted(中断)
            //
            // [为什么不带 error?]实测(test_date/pi-debug-1.json):
            //   pi 在自动重试时,会对[每一次失败的尝试]都发一条
            //   message_end(stopReason="error"),且内容为空(len=0)
            //   这些是中间产物 → 它们的错误已经由 auto_retry 气泡呈现
            //   若再挂“生成出错”,它会贴到[上一条正常回复]底部
            const sr = typeof m?.stopReason === "string" ? m.stopReason : undefined;
            const abnormal = sr === "length" || sr === "aborted" ? sr : undefined;
            return {
                kind: "endBubble",
                role,
                stopReason: abnormal,
                // token 用量 + 模型名(顶部状态栏的数据源 )
                usage: m?.usage,
                model: typeof m?.model === "string" ? m.model : undefined,
            };
        }

        /**
         * 任务级状态(驱动状态条 + 发送按钮形态)
         * - agent_start:任务开始(用户发消息后)→ working
         * - agent_settled:彻底空闲(重试/队列都空了)→ idle
         * (agent_end 不单独处理:它后面几乎总跟 settled)
         */
        case "agent_start": return { kind: "agentState", state: "working" }
        case "agent_settled": return { kind: "agentState", state: "idle" }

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
        case "compaction_start": return {
            kind: "compaction",
            phase: "start",
            reason: (event as { reason?: string }).reason,
        }
        case "compaction_end": {
            const e = event as {
                reason?: string;
                aborted?: boolean;
                willRetry?: boolean;
                errorMessage?: string;
                result?: { tokensBefore?: number; estimatedTokensAfter?: number };
            };
            return {
                kind: "compaction",
                phase: "end",
                reason: e.reason,
                aborted: e.aborted,
                willRetry: e.willRetry,
                errorMessage: e.errorMessage,
                tokensBefore: e.result?.tokensBefore,
                tokensAfter: e.result?.estimatedTokensAfter,
            };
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
        case "queue_update": return {
            kind: "queueUpdate",
            // 官方 JsonAgentSessionEvent 的联合体里[尚未收录 queue_update]
            //   (types 滞后于实际协议 实测确实会发 )
            //   → 这里做一次显式收窄 不用 as any 敷衍整个对象
            steering: [...(((event as { steering?: string[] }).steering) ?? [])],
            followUp: [...(((event as { followUp?: string[] }).followUp) ?? [])],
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
            const ev = raw as {
                attempt?: unknown;
                maxAttempts?: unknown;
                delayMs?: unknown;
                errorMessage?: unknown;
            };
            return {
                kind: "retryNotice",
                attempt: typeof ev.attempt === "number" ? ev.attempt : undefined,
                maxAttempts: typeof ev.maxAttempts === "number" ? ev.maxAttempts : undefined,
                delayMs: typeof ev.delayMs === "number" ? ev.delayMs : undefined,
                message: typeof ev.errorMessage === "string" ? ev.errorMessage : undefined,
            };
        }
        case "auto_retry_end": {
            const ev = raw as { success?: unknown; attempt?: unknown; finalError?: unknown };
            return {
                kind: "retryNotice",
                attempt: typeof ev.attempt === "number" ? ev.attempt : undefined,
                message: typeof ev.finalError === "string" ? ev.finalError : undefined,
                final: true,
                success: ev.success === true,
            };
        }

        /**
         * pi 扩展的 UI 请求 → 通知列列
         *
         * 实测只有两种 method(2026-10-02):
         *   notify    : { message, notifyType }        ← 有正文 进通知列表
         *   setStatus : { statusKey }                  只有 key,没有正文 → 暂不处理
         *
         * (真正需要[回复]的是 select / confirm / input 那类审批,
         *   目前样本里没出现过;以后遇到再扩展 )
         */
        case "extension_ui_request": {
            const ev = raw as { method?: unknown; message?: unknown; notifyType?: unknown };
            if (ev.method !== "notify") return undefined;
            const text = typeof ev.message === "string" ? ev.message.trim() : "";
            if (!text) return undefined;
            const t = ev.notifyType;
            const level = t === "success" || t === "warn" || t === "error" ? t : "info";
            return { kind: "notice", text, level };
        }

        /**
         * pi 进程的 stderr → 通知
         *
         * [为何归为 warn 而不是 error?]
         *   stderr 在实践里啥都有(如 “[deepseek-reasoning-chain] active ...” 明明是信息 )
         *   一律当 error 会干扰用户判断;用 warn(黄)更中性
         */
        case "stderr": {
            const ev = raw as { text?: unknown };
            const text = typeof ev.text === "string" ? ev.text.trim() : "";
            if (!text) return undefined;
            return { kind: "notice", text, level: "warn" };
        },
    }
    // const formatter = type ? formatMap[type] : undefined;
    // return formatter ? formatter(raw) : undefined;
}

/**
 * 从 message.content 里提取纯文本
 *
 * content 有两种形态(由导出数据实测):
 *   - 字符串:"hello"
 *   - 块数组:[{ type: "text", text: "..." }, { type: "image", ... }, ...]
 * 我们只取 text 块,其余(图片等)暂不处理.
 */
function extractText(content: unknown): string {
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