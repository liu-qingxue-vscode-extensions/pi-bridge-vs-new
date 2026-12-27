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
    makeProposalDraft,
    parseProposalDecisionRequest,
    type ProposalPayload,
} from "../bridge/proposal.js";

export const PAUSE_TOOL_NAME = "vs_pause";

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

    pi.registerTool({
        name: PROPOSE_TOOL_NAME,
        label: "VS Propose (needs review)",
        description:
            "向 VS Code 提交一份代码提案，由用户审核后再写入文件。" +
            "【何时使用】仅在以下情况主动使用：① 用户明确要求把修改作为提案先审核；" +
            "② 用户希望与 AI 协作，以慢而精的方式逐步审阅、打磨修改；" +
            "③ 以用户学习为核心目的之一（用户希望看到 diff 和解释后再决定是否接受）。" +
            "其他日常修改请直接使用原生 edit/write；提案不是默认修改方式，用户没有表达上述意图时不要主动把所有修改都做成提案。" +
            "【怎么提交】自动支持修改现有文件和创建新文件：" +
            "file 为相对工作区根目录的路径。" +
            "① 文件已存在 → 修改现有文件，二选一定位方式（不要同时提供）：" +
            "A) oldText：要替换的原文片段，必须与文件内容（含缩进/空行）完全一致，且在整个文件里唯一；" +
            "找不到或匹配到多处会直接报错，newText 是替换这段原文的文本；" +
            "B) startLine/endLine：1-based 行号范围（含端点，endLine 省略=只改 startLine 这一行），" +
            "newText 是替换后的整段文本（空串表示删除这些行）。" +
            "② 文件不存在 → 自动视为新建文件：不需要提供 startLine/endLine/oldText，" +
            "newText 必须是新文件的完整内容；宿主会先把文件创建出来供用户审核，" +
            "用户接受则保留文件，拒绝则删除这个新建文件（仅在上述适用场景下使用）。" +
            "explanation 写给用户看为什么这么改。" +
            "提交成功后会像普通工具一样返回，本轮继续执行、不会暂停；" +
            "只有需要停下来等待用户审核时，才用 vs_pause 包装调用本工具。" +
            "一次只提交一个提案（新提案会替换旧的未处理提案）。" +
            "用户之后在评论里讨论时，正常回答即可，不需要再调用本工具。" +
            "等待用户对提案做出反应，无论是接受还是拒绝，你都会收到明确反馈,没收到=还没处理",
        promptSnippet: "vs_propose: submit a code proposal for user review ONLY when user asks for review, wants slow/careful collaboration, or learning is a goal; not the default edit path",
        promptGuidelines: [
            "提案不是默认修改方式：仅在用户明确要求审核/提案、希望慢而精地协作审阅、或把学习作为核心目的之一时使用；其他日常修改直接用 edit/write。",
            "在适用场景下修改现有文件优先用 oldText 定位（不用记行号）：传要替换的原文片段，注意缩进/空行完全一致且全文件唯一；也可以改用 startLine/endLine 行范围，但两者不能同时给。",
            "oldText 找不到或匹配到多处会直接报错，此时补更多上下文使其唯一，不要猜行号。",
            "在适用场景下创建新文件时用 vs_propose：传一个不存在的 file 路径和完整 newText，不要传 startLine/endLine/oldText；不要用 write 工具直接创建；普通场景直接用原生写文件工具。",
            "提交提案后如需立即停下来等待用户审核，用 vs_pause 包装 vs_propose；直接调用 vs_propose 不会暂停，会继续后续步骤。",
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
                            `需要暂停等待用户时用 vs_pause 包装；用户之后讨论时正常回答即可。`,
                    },
                ],
                details: { proposalId, baseHash: payload.baseHash },
            };
        },
    });

    pi.registerTool({
        name: PAUSE_TOOL_NAME,
        label: "VS Pause (run tool, then pause)",
        description:
            "包装执行另一个工具，并在它成功后暂停本轮：工具结果写入后不再请求下一轮模型，等待用户处理。" +
            "用法：tool 填写目标工具名，args 填写目标工具的参数对象；" +
            "例如 { tool: \"vs_propose\", args: { file, oldText, newText, explanation } }（也可用 startLine/endLine 代替 oldText）。" +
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
