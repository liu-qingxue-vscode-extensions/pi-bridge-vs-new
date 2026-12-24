/**
 * in-pi - 跑在 pi 进程内部的扩展
 *
 * [工具]
 *   · vs_propose: 提交一份行级代码修改提案（普通工具，不暂停，成功后继续本轮）
 *   · vs_pause: 包装执行另一个工具；成功时返回 terminate:true，让本轮在当前批次后停下
 *     （pi 原生早停只在整批所有工具结果都 terminate:true 时生效）
 *
 * 提案本体会在 VS Code 评论线程里由用户审核；讨论时是普通 prompt/assistant 正文。
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { type AgentToolResult, type ExtensionAPI, type ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { registerTourTools } from "./tour-tools.js";
import {
    PROPOSAL_DECISION_CUSTOM_TYPE,
    PROPOSAL_DECISION_INTERNAL_PREFIX,
    PROPOSAL_ENTRY_CUSTOM_TYPE,
    PROPOSE_TOOL_NAME,
    formatProposalDecision,
    hashText,
    makeProposalDraft,
    parseProposalDecisionRequest,
    type ProposalPayload,
} from "../bridge/proposal.js";

export const PAUSE_TOOL_NAME = "vs_pause";

interface ProposeArgs {
    file: string;
    startLine: number;
    endLine?: number;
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

    pi.registerTool({
        name: PROPOSE_TOOL_NAME,
        label: "VS Propose (needs review)",
        description:
            "向 VS Code 提交一份行级代码修改提案，由用户审核后才真正写入文件。" +
            "file 为相对工作区根目录的路径；startLine/endLine 为 1-based 行号（含端点）；" +
            "newText 是替换后的整段文本（空串表示删除这些行）；explanation 写给用户看为什么这么改。" +
            "提交成功后会像普通工具一样返回，本轮继续执行、不会暂停；" +
            "只有需要停下来等待用户审核时，才用 vs_pause 包装调用本工具。" +
            "一次只提交一个提案（新提案会替换旧的未处理提案）。" +
            "用户之后在评论里讨论时，正常回答即可，不需要再调用本工具。" +
            "等待用户对提案做出反应，无论是接受还是拒绝，你都会收到明确反馈,没收到=还没处理",
        promptSnippet: "vs_propose: submit a line-range code change proposal for user review",
        promptGuidelines: [
            "提交提案后如需立即停下来等待用户审核，用 vs_pause 包装 vs_propose；直接调用 vs_propose 不会暂停，会继续后续步骤。",
        ],
        parameters: Type.Object({
            file: Type.String({ description: "相对于工作区根目录的文件路径" }),
            startLine: Type.Number({ description: "起始行号（1-based，含）" }),
            endLine: Type.Optional(
                Type.Number({ description: "结束行号（1-based，含）；不填=只替换 startLine 这一行" }),
            ),
            newText: Type.String({ description: "替换后的整段文本；空串=删除选中的行" }),
            explanation: Type.String({ description: "为什么这样改，显示给用户审核" }),
        }),
        async execute(
            _toolCallId: string,
            params: ProposeArgs,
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
            const abs = path.resolve(process.cwd(), file);
            let raw: string;
            try {
                raw = readFileSync(abs, "utf8");
            } catch (err) {
                return {
                    content: [{ type: "text", text: `提案未创建: 读不到文件 ${file}: ${String(err)}` }],
                    details: {},
                    isError: true,
                };
            }

            const proposalId = `p-${Date.now().toString(36)}-${(proposalSeq++).toString(36)}`;
            const draft = makeProposalDraft({
                proposalId,
                file,
                startLine: Number(params.startLine),
                endLine: params.endLine === undefined ? undefined : Number(params.endLine),
                newText: typeof params.newText === "string" ? params.newText : "",
                explanation: typeof params.explanation === "string" ? params.explanation : "",
                raw,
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
            return {
                content: [
                    {
                        type: "text",
                        text:
                            `提案 ${proposalId} 已提交，等待用户在 VS Code 中审核` +
                            `（${file}:${payload.startLine}-${payload.endLine}）。` +
                            `需要暂停等待用户时用 vs_pause 包装；用户之后讨论时正常回答即可。`,
                    },
                ],
                details: { proposalId, baseHash: hashText(raw) },
            };
        },
    });

    pi.registerTool({
        name: PAUSE_TOOL_NAME,
        label: "VS Pause (run tool, then pause)",
        description:
            "包装执行另一个工具，并在它成功后暂停本轮：工具结果写入后不再请求下一轮模型，等待用户处理。" +
            "用法：tool 填写目标工具名，args 填写目标工具的参数对象；" +
            "例如 { tool: \"vs_propose\", args: { file, startLine, endLine, newText, explanation } }。" +
            "直接调用目标工具不会暂停；只有通过 vs_pause 包装才会暂停。" +
            "目标工具失败时不暂停（返回错误，便于你继续修正）。" +
            "不能包装 vs_pause 自身；也不要拿它包装普通只读/编辑工具。" +
            "注意：pi 的原生早停要求同一批所有工具结果都带 terminate，因此需要暂停时本轮尽量只调用 vs_pause 这一个工具。",
        promptSnippet: "vs_pause: wrap another tool call and pause the turn for user review",
        promptGuidelines: [
            "只有确实需要停下来等待用户处理时才用 vs_pause 包装目标工具（例如提交提案后等待审核）；普通操作不要包。",
            "需要暂停时本轮尽量只调用 vs_pause 一次，避免同批其它工具阻止原生 terminate 生效。",
        ],
        reachesTools: (input) => {
            const tool = typeof input?.tool === "string" ? input.tool.trim() : "";
            return tool ? [tool] : [];
        },
        parameters: Type.Object({
            tool: Type.String({ description: "要包装调用的目标工具名（例如 vs_propose）" }),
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
            if (!isError) {
                content.push({
                    type: "text",
                    text: `已通过 ${PAUSE_TOOL_NAME} 包装执行 ${target}；本轮将在工具结果写入后暂停，等待用户处理。`,
                });
            }
            return {
                content,
                details: {
                    wrappedTool: target,
                    innerIsError: isError,
                    innerDetails: inner.details ?? null,
                },
                ...(isError ? { isError: true } : { terminate: true }),
            };
        },
    });
    // 接受/拒绝决定：宿主用内部前缀走 RPC prompt → 这里拦截（不产生用户消息）
    //   requestModel=true 时按 custom message 触发模型请求；false 只进上下文不触发
    pi.on("input", (event, ctx) => {
        if (!event.text.startsWith(PROPOSAL_DECISION_INTERNAL_PREFIX)) return;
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
        return { action: "handled" };
    });

    registerTourTools(pi);

}
