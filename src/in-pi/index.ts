/**
 * in-pi - 跑在 pi 进程内部的扩展
 *
 * [工具]
 *   · vs_propose_single: 单提案（一次原子修改，提交给用户审核，普通工具不暂停）
 *   · vs_pause: 包装执行另一个工具；成功时返回 terminate:true，让本轮在当前批次后停下
 *   · vs_proposal_start / vs_proposal_wrap / vs_proposal_end: 提案监控（连续操作录制）
 *
 * 提案本体会在 VS Code 评论线程里由用户审核；讨论时是普通 prompt/assistant 正文。
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { type AgentToolResult, type ExtensionAPI, type ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { registerTourTools } from "./tour-tools.js";
import { registerDraftCommand } from "./draft-command.js";
import { createProposalTools } from "./proposal-tools.js";
import { captureDraftSnapshot } from "../bridge/draft/repo.js";
import {
    WAIT_TRANSLATE_GATE_TITLE,
    buildWaitTranslateGateMessage,
    gatedToolCallIds,
} from "../bridge/translate-gate.js";
import {
    IN_PI_PROPOSE_META,
    IN_PI_PAUSE_META,
    PAUSE_TOOL_NAME,
} from "./tool-meta.js";
import {
    PROPOSAL_DECISION_CUSTOM_TYPE,
    PROPOSAL_DECISION_INTERNAL_PREFIX,
    PROPOSAL_ENTRY_CUSTOM_TYPE,
    formatProposalDecision,
    buildProposalPatch,
    makeProposalDraft,
    parseProposalDecisionRequest,
    type ProposalPayload,
} from "../bridge/proposal.js";
import {
    PROPOSAL_REVIEW_CUSTOM_TYPE,
    PROPOSAL_REVIEW_INTERNAL_PREFIX,
    formatProposalReviewResult,
    parseProposalReviewRequest,
} from "../bridge/proposal-take.js";

export { PAUSE_TOOL_NAME };

interface ProposeArgs {
    file: string;
    startLine?: number;
    endLine?: number;
    oldText?: string;
    newText: string;
    explanation: string;
}

interface PauseArgs {
    tool: string;
    args?: Record<string, unknown>;
}

export default function (pi: ExtensionAPI): void {
    /** 提案 id 序号（同一毫秒多个提案也不能撞 id） */
    let proposalSeq = 0;

    /** 思考结束→工具结果回模型前的等待闸门（同一轮多工具结果共享一次确认） */
    interface WaitTranslateGate {
        ids: Set<string>;
        decision: Promise<boolean> | null;
    }
    const proposalTools = createProposalTools(pi);
    let waitGate: WaitTranslateGate | null = null;
    pi.on("message_end", (event) => {
        if (event.message.role !== "assistant") {
            waitGate = null;
            return;
        }
        const ids = gatedToolCallIds(event.message.content);
        waitGate = ids.length > 0 ? { ids: new Set(ids), decision: null } : null;
    });
    pi.on("agent_end", () => {
        waitGate = null;
    });
    // 工具已经执行完毕：先记录草稿仓库快照（有变化才提交），再做等翻译闸门
    pi.on("tool_result", async (event, ctx) => {
        try {
            const root = typeof ctx.cwd === "string" && ctx.cwd.trim() ? ctx.cwd : process.cwd();
            let sessionId: string | null = null;
            try {
                const sm = ctx.sessionManager;
                if (sm && typeof sm.getSessionId === "function") sessionId = sm.getSessionId() || null;
            } catch {
                sessionId = null;
            }
            await captureDraftSnapshot(root, {
                toolName: event.toolName,
                toolCallId: event.toolCallId,
                parentToolCallId: event.parentToolCallId ?? null,
                sessionId,
                isError: event.isError,
                proposalDescription: proposalTools.descriptionForResult(event),
            });
        } catch (err) {
            console.error("pi-bridge-vs: draft capture failed:", err);
        }

        const gate = waitGate;
        if (!gate || !gate.ids.has(event.toolCallId)) return;
        if (!ctx.hasUI) return;
        if (!gate.decision) {
            gate.decision = ctx.ui.confirm(
                WAIT_TRANSLATE_GATE_TITLE,
                buildWaitTranslateGateMessage(event.toolName),
            );
        }
        const proceed = await gate.decision;
        if (!proceed) ctx.abort(); // “否”：工具已执行完不回溯，直接停掉本轮流程
    });

    pi.registerTool({
        ...IN_PI_PROPOSE_META,
        promptSnippet: "vs_propose_single: submit ONE atomic code proposal for user review ONLY when user asks for review, wants slow/careful collaboration, or learning is a goal; not the default edit path",
        promptGuidelines: [
            "vs_propose_single 是单提案：只用于一次原子修改；提案不是默认修改方式：仅在用户明确要求审核/提案、希望慢而精地协作审阅、或把学习作为核心目的之一时使用；其他日常修改直接用 edit/write，不要主动把所有修改都做成提案。",
            "如果用户要的是开始监控/录制一段连续操作/把多步修改合成一个提案，不要连续调用 vs_propose_single，应使用提案监控工具 vs_proposal_start / vs_proposal_wrap / vs_proposal_end。",
            "在适用场景下修改现有文件优先用 oldText 定位（不用记行号）：传要替换的原文片段，注意缩进/空行完全一致且全文件唯一；也可以改用 startLine/endLine 行范围，但两者不能同时给。",
            "oldText 找不到或匹配到多处会直接报错，此时补更多上下文使其唯一，不要猜行号。",
            "在适用场景下创建新文件时用 vs_propose_single：传一个不存在的 file 路径和完整 newText，不要传 startLine/endLine/oldText；不要用 write 工具直接创建；普通场景直接用原生写文件工具。",
            "提交单提案后如需立即停下来等待用户审核，用 vs_pause 包装 vs_propose_single；直接调用 vs_propose_single 不会暂停，会继续后续步骤。",
        ],
        parameters: Type.Object({
            file: Type.String({ description: "相对于工作区根目录的文件路径" }),
            oldText: Type.Optional(
                Type.String({
                    description:
                        "修改现有文件时定位用：要替换的原文片段，必须与文件完全一致且全文件唯一；与 startLine/endLine 二选一；新建文件不需要",
                }),
            ),
            startLine: Type.Optional(
                Type.Number({
                    description:
                        "修改现有文件时定位用：起始行号（1-based，含）；与 oldText 二选一；新建文件不需要",
                }),
            ),
            endLine: Type.Optional(
                Type.Number({ description: "结束行号（1-based，含）；不填=只替换 startLine 这一行；新建文件不需要" }),
            ),
            newText: Type.String({
                description: "修改现有文件=替换后的整段文本（空串=删除选中的行）；新建文件=新文件的完整内容",
            }),
            explanation: Type.String({ description: "为什么这样改，显示给用户审核" }),
        }),
        async execute(
            _toolCallId: string,
            params: ProposeArgs,
            _signal: AbortSignal | undefined,
            _onUpdate: unknown,
            ctx: ExtensionToolContext,
        ): Promise<AgentToolResult<Record<string, unknown>>> {
            const file = typeof params?.file === "string" ? params.file.trim() : "";
            if (!file) {
                return { content: [{ type: "text", text: "提案未创建: file 不能为空" }], details: {}, isError: true };
            }
            if (path.isAbsolute(file)) {
                return {
                    content: [{ type: "text", text: "提案未创建: file 必须是相对工作区根目录的路径" }],
                    details: {},
                    isError: true,
                };
            }
            const root = process.cwd();
            const abs = path.resolve(root, file);
            const rel = path.relative(root, abs);
            if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
                return {
                    content: [{ type: "text", text: "提案未创建: file 必须位于工作区根目录内" }],
                    details: {},
                    isError: true,
                };
            }

            // 自动判定：读不到（ENOENT）→ 新建文件；读得到 → 行级修改
            let raw: string | undefined;
            let isCreate = false;
            try {
                raw = readFileSync(abs, "utf8");
            } catch (err) {
                const code = (err as NodeJS.ErrnoException | null)?.code;
                if (code === "ENOENT") isCreate = true;
                else {
                    return {
                        content: [{ type: "text", text: `提案未创建: 读不到文件 ${file}: ${String(err)}` }],
                        details: {},
                        isError: true,
                    };
                }
            }
            if (!isCreate) {
                const hasText = params.oldText !== undefined;
                const hasRange = params.startLine !== undefined || params.endLine !== undefined;
                if (hasText && hasRange) {
                    return {
                        content: [
                            {
                                type: "text",
                                text: "提案未创建: oldText 与 startLine/endLine 二选一，不要同时提供",
                            },
                        ],
                        details: {},
                        isError: true,
                    };
                }
                if (!hasText && params.startLine === undefined) {
                    return {
                        content: [
                            {
                                type: "text",
                                text:
                                    `提案未创建: 文件 ${file} 已存在，修改现有文件必须提供 oldText 或 startLine/endLine；` +
                                    "只有目标文件不存在时才会自动按新建文件处理",
                            },
                        ],
                        details: {},
                        isError: true,
                    };
                }
            }

            const proposalId = `p-${Date.now().toString(36)}-${(proposalSeq++).toString(36)}`;
            const draft = isCreate
                ? makeProposalDraft({
                      proposalId,
                      mode: "create",
                      file,
                      newText: typeof params.newText === "string" ? params.newText : "",
                      explanation: typeof params.explanation === "string" ? params.explanation : "",
                      at: Date.now(),
                  })
                : params.oldText !== undefined
                    ? makeProposalDraft({
                          proposalId,
                          mode: "edit",
                          locate: "text",
                          file,
                          oldText: typeof params.oldText === "string" ? params.oldText : "",
                          newText: typeof params.newText === "string" ? params.newText : "",
                          explanation: typeof params.explanation === "string" ? params.explanation : "",
                          raw: raw ?? "",
                          at: Date.now(),
                      })
                    : makeProposalDraft({
                          proposalId,
                          mode: "edit",
                          locate: "range",
                          file,
                          startLine: Number(params.startLine),
                          endLine: params.endLine === undefined ? undefined : Number(params.endLine),
                          newText: typeof params.newText === "string" ? params.newText : "",
                          explanation: typeof params.explanation === "string" ? params.explanation : "",
                          raw: raw ?? "",
                          at: Date.now(),
                      });
            if (!draft.ok) {
                return {
                    content: [{ type: "text", text: `提案未创建: ${draft.error}` }],
                    details: {},
                    isError: true,
                };
            }

            const payload: ProposalPayload = draft.proposal;
            pi.appendEntry(PROPOSAL_ENTRY_CUSTOM_TYPE, payload);
            proposalTools.markSingleProposal(proposalId, ctx);
            const target =
                payload.mode === "create"
                    ? `${file}（新建文件）`
                    : `${file}:${payload.startLine}-${payload.endLine}`;
            return {
                content: [
                    {
                        type: "text",
                        text:
                            `提案 ${proposalId} 已提交，等待用户在 VS Code 中审核（${target}）。` +
                            `需要暂停等待用户时用 vs_pause 包装 vs_propose_single；用户之后讨论时正常回答即可。`,
                    },
                ],
                details: {
                    proposalId,
                    baseHash: payload.baseHash,
                    mode: payload.mode,
                    file: payload.file,
                    patch: buildProposalPatch(payload),
                },
            };
        },
    });

    pi.registerTool({
        ...IN_PI_PAUSE_META,
        promptSnippet: "vs_pause: wrap another tool call and pause the turn for user review",
        promptGuidelines: [
            "只有确实需要停下来等待用户处理时才用 vs_pause 包装目标工具（例如用 vs_pause 包装 vs_propose_single 后等待审核）；普通操作不要包。",
            "需要暂停时本轮尽量只调用 vs_pause 一次，避免同批其它工具阻止原生 terminate 生效。",
            "提案监控期间不能直接调用 vs_pause，也不能用 vs_proposal_wrap 包装 vs_pause。",
        ],
        reachesTools: (input) => {
            const tool = typeof input?.tool === "string" ? input.tool.trim() : "";
            return tool ? [tool] : [];
        },
        parameters: Type.Object({
            tool: Type.String({ description: "要包装调用的目标工具名（例如 vs_propose_single）" }),
            args: Type.Optional(
                Type.Record(Type.String(), Type.Unknown(), {
                    description: "传给目标工具的参数对象（省略等于 {}）",
                }),
            ),
        }),
        async execute(
            _toolCallId: string,
            params: PauseArgs,
            signal: AbortSignal | undefined,
            _onUpdate: unknown,
            ctx: ExtensionToolContext,
        ): Promise<AgentToolResult<Record<string, unknown>>> {
            const target = typeof params?.tool === "string" ? params.tool.trim() : "";
            if (!target) {
                return { content: [{ type: "text", text: "vs_pause 未执行: tool 不能为空" }], details: {}, isError: true };
            }
            if (target === PAUSE_TOOL_NAME) {
                return {
                    content: [{ type: "text", text: "vs_pause 未执行: 不能包装 vs_pause 自身" }],
                    details: {},
                    isError: true,
                };
            }
            if (!ctx || typeof ctx.executeTool !== "function") {
                return {
                    content: [{ type: "text", text: "vs_pause 未执行: 当前环境不支持嵌套调用工具" }],
                    details: {},
                    isError: true,
                };
            }

            let args: Record<string, unknown> = {};
            if (params?.args !== undefined) {
                if (typeof params.args !== "object" || params.args === null || Array.isArray(params.args)) {
                    return {
                        content: [{ type: "text", text: "vs_pause 未执行: args 必须是对象" }],
                        details: {},
                        isError: true,
                    };
                }
                args = params.args;
            }

            const outcome = await ctx.executeTool(target, args, { signal });
            const inner = outcome.result;
            const isError = outcome.isError === true || inner.isError === true;
            const content = Array.isArray(inner.content) ? [...inner.content] : [];
            const wrapperText = isError
                ? null
                : `已通过 ${PAUSE_TOOL_NAME} 包装执行 ${target}；本轮将在工具结果写入后暂停，等待用户处理。`;
            if (wrapperText) {
                content.push({ type: "text", text: wrapperText });
            }
            return {
                content,
                details: {
                    wrappedTool: target,
                    innerIsError: isError,
                    innerDetails: inner.details ?? null,
                    wrapperText,
                },
                ...(isError ? { isError: true } : { terminate: true }),
            };
        },
    });
    // 接受/拒绝决定与监控审核结果：宿主用内部前缀走 RPC prompt → 这里拦截（不产生用户消息）
    //   requestModel=true 时按 custom message 触发模型请求；false 只进上下文不触发
    pi.on("input", (event, ctx) => {
        if (event.text.startsWith(PROPOSAL_DECISION_INTERNAL_PREFIX)) {
            const req = parseProposalDecisionRequest(event.text.slice(PROPOSAL_DECISION_INTERNAL_PREFIX.length));
            if (!req) return { action: "handled" };
            const message = {
                customType: PROPOSAL_DECISION_CUSTOM_TYPE,
                content: formatProposalDecision(req.decision),
                display: true,
                details: req.decision,
            };
            if (req.requestModel) {
                if (ctx.isIdle()) pi.sendMessage(message, { triggerTurn: true });
                else pi.sendMessage(message, { triggerTurn: true, deliverAs: "followUp" });
            } else {
                pi.sendMessage(message, { triggerTurn: false });
            }
            proposalTools.resolveSingleDecision(req.decision.proposalId, ctx);
            return { action: "handled" };
        }
        if (event.text.startsWith(PROPOSAL_REVIEW_INTERNAL_PREFIX)) {
            const req = parseProposalReviewRequest(
                event.text.slice(PROPOSAL_REVIEW_INTERNAL_PREFIX.length),
            );
            if (!req) return { action: "handled" };
            const message = {
                customType: PROPOSAL_REVIEW_CUSTOM_TYPE,
                content: formatProposalReviewResult(req.result),
                display: true,
                details: req.result,
            };
            if (req.requestModel) {
                if (ctx.isIdle()) pi.sendMessage(message, { triggerTurn: true });
                else pi.sendMessage(message, { triggerTurn: true, deliverAs: "followUp" });
            } else {
                pi.sendMessage(message, { triggerTurn: false });
            }
            proposalTools.resolveTakeReview(req.result.takeId, ctx);
            return { action: "handled" };
        }
    });

    registerDraftCommand(pi, () => proposalTools.resetState());
    registerTourTools(pi);
}
