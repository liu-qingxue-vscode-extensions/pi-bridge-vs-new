/**
 * in-pi - 跑在 pi 进程内部的扩展
 *
 * [单提案工具 vs_propose]
 *   模型直接调用它（完整参数 schema 在自己身上）；它校验文件行范围、生成提案，
 *   appendEntry 成会话自定义事件交给 VS Code 宿主（不落盘、不写文件）。
 *   成功时工具结果带 terminate:true：pi 落盘并渲染这条工具结果后，直接结束本批次，
 *   不再请求下一轮模型；用户讨论时是普通 prompt/assistant 正文，不需要工具。
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
    PROPOSAL_ENTRY_CUSTOM_TYPE,
    PROPOSE_TOOL_NAME,
    hashText,
    makeProposalDraft,
    type ProposalPayload,
} from "../bridge/proposal.js";

interface ProposeArgs {
    file: string;
    startLine: number;
    endLine?: number;
    newText: string;
    explanation: string;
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
            "提交成功后本轮会直接暂停，等待用户处理；一次只提交一个提案（新提案会替换旧的未处理提案）。" +
            "用户之后在评论里讨论时，正常回答即可，不需要再调用本工具。",
        promptSnippet: "vs_propose: submit a line-range code change proposal and pause for review",
        parameters: Type.Object({
            file: Type.String({ description: "相对于工作区根目录的文件路径" }),
            startLine: Type.Number({ description: "起始行号（1-based，含）" }),
            endLine: Type.Optional(Type.Number({ description: "结束行号（1-based，含）；不填=只替换 startLine 这一行" })),
            newText: Type.String({ description: "替换后的整段文本；空串=删除选中的行" }),
            explanation: Type.String({ description: "为什么这样改，显示给用户审核" }),
        }),
        async execute(
            _toolCallId: string,
            params: ProposeArgs,
        ): Promise<{
            content: { type: "text"; text: string }[];
            details: Record<string, unknown>;
            isError?: boolean;
            terminate?: boolean;
        }> {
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
                            `本轮已暂停；用户之后讨论时正常回答即可。`,
                    },
                ],
                details: { proposalId, baseHash: hashText(raw) },
                terminate: true,
            };
        },
    });
}
