/**
 * proposal-tools - 提案录制模式（start / 包装描述 / end）
 *
 * 当前阶段：
 *   · 草稿仓库持续记录每次工具调用快照；
 *   · start/end 只在会话里标记一个片段（vs-proposal-take），不做回退/审核；
 *   · 提案监控模式下顶层普通工具调用被拦截，必须用 vs_proposal_wrap 包装；
 *   · 包装描述通过 wrapperCallId → proposalDescription 映射交给 tool_result 捕获；
 *   · wrapper 不可包装 start/end/pause/自身；提案监控模式下直接可用工具只有 wrap 和 end。
 */
import type { AgentToolResult, ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
    PROPOSAL_END_TOOL_NAME,
    PROPOSAL_START_TOOL_NAME,
    PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE,
    PROPOSAL_WRAP_TOOL_NAME,
    type ProposalTakeEntry,
} from "../bridge/proposal-take.js";
import {
    applyProposalStatus,
    clearProposalStatus,
    type ProposalStatusState,
    type StatusUiContext,
} from "../bridge/proposal-status.js";
import {
    captureDraftSnapshot,
    createDraftProposalRef,
    createDraftRepo,
    deleteDraftProposalRef,
    draftRepoExists,
    isGitRepository,
    readDraftHead,
    restoreDraftSnapshot,
    setDraftHead,
} from "../bridge/draft/repo.js";
import {
    IN_PI_PROPOSAL_END_META,
    IN_PI_PROPOSAL_START_META,
    IN_PI_PROPOSAL_WRAP_META,
    PAUSE_TOOL_NAME,
} from "./tool-meta.js";

interface ProposalWrapArgs {
    tool?: unknown;
    args?: unknown;
    proposalDescription?: unknown;
}

interface ActiveTake {
    takeId: string;
    workspaceRoot: string;
    startCommit: string | null;
}

export interface ProposalToolRuntime {
    /** 根据 tool_result 事件（parentToolCallId 可追溯到包装调用）取提案描述 */
    descriptionForResult: (event: { parentToolCallId?: string; toolCallId: string }) => string | null;
    isProposalActive: () => boolean;
    /** 单提案已提交，进入小提案审核状态（仅非监控状态下切状态） */
    markSingleProposal: (proposalId: string, ctx?: StatusUiContext) => void;
    /** 单提案已决策（接受/拒绝）→ 回无 */
    resolveSingleDecision: (proposalId: string, ctx?: StatusUiContext) => void;
    /** 大提案审核结果到达 → 回无 */
    resolveTakeReview: (takeId: string, ctx?: StatusUiContext) => void;
    /** 草稿仓库重置等破坏性动作：清空内存中的提案状态 */
    resetState: () => void;
}

function workspaceRoot(ctx: ExtensionToolContext | undefined): string {
    const cwd = ctx?.cwd;
    return typeof cwd === "string" && cwd.trim() ? cwd : process.cwd();
}

function errResult(text: string): AgentToolResult<Record<string, unknown>> {
    return { content: [{ type: "text", text }], details: {}, isError: true };
}

function newTakeId(): string {
    return `take-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createProposalTools(pi: ExtensionAPI): ProposalToolRuntime {
    let active: ActiveTake | null = null;
    /** wrapper toolCallId → proposalDescription（null 表示显式无描述） */
    const wrapperDescriptions = new Map<string, string | null>();
    /** 常驻提案状态：当前状态 + 对应提案/录制 id */
    let statusState: { state: ProposalStatusState; id: string | null } = { state: "idle", id: null };

    const setStatusState = (
        ctx: StatusUiContext | undefined,
        state: ProposalStatusState,
        id: string | null = null,
    ): void => {
        statusState = { state, id };
        applyProposalStatus(ctx, state);
    };

    const lookupDescription = (parentId: string | undefined): string | null => {
        let id = typeof parentId === "string" ? parentId.trim() : "";
        while (id) {
            if (wrapperDescriptions.has(id)) return wrapperDescriptions.get(id) ?? null;
            const slash = id.lastIndexOf("/");
            if (slash < 0) break;
            id = id.slice(0, slash);
        }
        return null;
    };

    pi.on("tool_call", (event) => {
        if (!active) return;
        if (event.parentToolCallId) return; // 包装器内部的 nested call
        if (event.toolName === PROPOSAL_WRAP_TOOL_NAME) return;
        if (event.toolName === PROPOSAL_END_TOOL_NAME) return;
        return {
            block: true,
            reason:
                `当前处于提案监控模式：直接可用的只有 ${PROPOSAL_WRAP_TOOL_NAME} 与 ${PROPOSAL_END_TOOL_NAME}；` +
                `普通工具必须用 ${PROPOSAL_WRAP_TOOL_NAME} 包装调用，结束时直接调用 ${PROPOSAL_END_TOOL_NAME}。`,
        };
    });

    pi.on("session_start", (_event, ctx) => {
        // 常驻状态：会话一开始就上报“无”，后续随提案生命周期更新
        setStatusState(ctx, "idle");
    });

    pi.on("session_shutdown", (_event, ctx) => {
        active = null;
        wrapperDescriptions.clear();
        statusState = { state: "idle", id: null };
        clearProposalStatus(ctx);
    });

    pi.registerTool({
        ...IN_PI_PROPOSAL_START_META,
        promptSnippet: `${PROPOSAL_START_TOOL_NAME}: start proposal monitoring (requires a Git workspace)`,
        promptGuidelines: [
            `只有用户明确要求进入提案监控模式/录制一段提案时，才调用 ${PROPOSAL_START_TOOL_NAME}；当前工作区必须是 Git 仓库。`,
            `调用 ${PROPOSAL_START_TOOL_NAME} 时请单独调用，不要和普通工具放在同一批里。`,
            `进入提案监控模式后，直接可用的只有 ${PROPOSAL_WRAP_TOOL_NAME} 和 ${PROPOSAL_END_TOOL_NAME}；普通工具用 ${PROPOSAL_WRAP_TOOL_NAME} 包装调用，结束时直接调用 ${PROPOSAL_END_TOOL_NAME}。`,
        ],
        parameters: Type.Object({}),
        async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
            if (active) return errResult("已经在提案监控模式中，不能重复开始");
            const root = workspaceRoot(ctx);
            if (!(await isGitRepository(root))) {
                return errResult("无法开始提案监控：当前工作区不是 Git 仓库");
            }
            if (!draftRepoExists(root)) {
                try {
                    await createDraftRepo(root);
                } catch (err) {
                    console.error("pi-bridge-vs: auto create draft repo failed:", err);
                    return errResult("无法开始提案监控：初始化录制记录失败");
                }
            }
            const cap = await captureDraftSnapshot(root, { toolName: PROPOSAL_START_TOOL_NAME });
            if (!cap.ok) return errResult(`无法开始提案监控：${cap.error ?? cap.reason ?? "未知错误"}`);
            const startCommit = await readDraftHead(root);
            const takeId = newTakeId();
            active = { takeId, workspaceRoot: root, startCommit };
            setStatusState(ctx, "monitoring", takeId);
            const entry: ProposalTakeEntry = {
                version: 1,
                takeId,
                phase: "start",
                at: Date.now(),
                workspaceRoot: root,
                startCommit,
            };
            pi.appendEntry(PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE, entry);
            return {
                content: [
                    {
                        type: "text",
                        text:
                            `已进入提案监控模式（${takeId}）。` +
                            `接下来直接可用的只有 ${PROPOSAL_WRAP_TOOL_NAME} 和 ${PROPOSAL_END_TOOL_NAME}；` +
                            `普通工具必须用 ${PROPOSAL_WRAP_TOOL_NAME} 包装调用（可带 proposalDescription），结束时直接调用 ${PROPOSAL_END_TOOL_NAME}。`,
                    },
                ],
                details: { takeId, startCommit },
            };
        },
    });

    pi.registerTool({
        ...IN_PI_PROPOSAL_WRAP_META,
        promptSnippet: `${PROPOSAL_WRAP_TOOL_NAME}: wrap a tool call with an optional proposal description`,
        promptGuidelines: [
            `提案监控模式下调用普通工具必须用 ${PROPOSAL_WRAP_TOOL_NAME}：传 tool（目标工具名）、args（目标工具参数对象）、可选 proposalDescription（提案描述，这一步的意图）。`,
            `${PROPOSAL_WRAP_TOOL_NAME} 的 args 必须是结构化参数对象本身，不能是 JSON 字符串（不要传 "args": "{\"path\": ...}"）。`,
            `${PROPOSAL_WRAP_TOOL_NAME} 的 args 必须匹配目标工具的原生参数 schema；例如包装 edit 时用 { path, edits: [{ oldText, newText }] }，不要把 oldText/newText 直接放在 args 顶层。`,
            `一次工具调用就算修改多个文件也只生成同一帧，审核时整帧一起通过/拒绝；不要为了拆帧而把同一个工具操作拆成多次包装调用。`,
            `不要包装 ${PROPOSAL_START_TOOL_NAME}、${PROPOSAL_END_TOOL_NAME}、${PAUSE_TOOL_NAME} 或 ${PROPOSAL_WRAP_TOOL_NAME} 自身，避免嵌套。`,
        ],
        reachesTools: (input: unknown) => {
            const tool =
                input && typeof input === "object"
                    ? Object.getOwnPropertyDescriptor(input, "tool")?.value
                    : undefined;
            const name = typeof tool === "string" ? tool.trim() : "";
            if (
                !name ||
                name === PROPOSAL_WRAP_TOOL_NAME ||
                name === PROPOSAL_START_TOOL_NAME ||
                name === PROPOSAL_END_TOOL_NAME ||
                name === PAUSE_TOOL_NAME
            ) {
                return [];
            }
            return [name];
        },
        parameters: Type.Object({
            tool: Type.String({ description: "要包装执行的目标工具名" }),
            args: Type.Optional(
                Type.Record(Type.String(), Type.Unknown(), {
                    description: "传给目标工具的参数对象（省略等于 {}）",
                }),
            ),
            proposalDescription: Type.Optional(
                Type.String({ description: "提案描述：这一步修改的意图（可选，没有则记为 null）" }),
            ),
        }),
        async execute(
            toolCallId: string,
            params: ProposalWrapArgs,
            signal: AbortSignal | undefined,
            _onUpdate: unknown,
            ctx: ExtensionToolContext,
        ): Promise<AgentToolResult<Record<string, unknown>>> {
            const target = typeof params?.tool === "string" ? params.tool.trim() : "";
            if (!target) return errResult(`${PROPOSAL_WRAP_TOOL_NAME} 未执行: tool 不能为空`);
            if (target === PROPOSAL_WRAP_TOOL_NAME) {
                return errResult(`${PROPOSAL_WRAP_TOOL_NAME} 未执行: 不能包装自身`);
            }
            if (target === PAUSE_TOOL_NAME) {
                return errResult(`${PROPOSAL_WRAP_TOOL_NAME} 未执行: 不能包装 ${PAUSE_TOOL_NAME}`);
            }
            if (target === PROPOSAL_START_TOOL_NAME) {
                return errResult(`${PROPOSAL_WRAP_TOOL_NAME} 未执行: 不能包装 ${PROPOSAL_START_TOOL_NAME}`);
            }
            if (target === PROPOSAL_END_TOOL_NAME) {
                return errResult(`${PROPOSAL_WRAP_TOOL_NAME} 未执行: 不能包装 ${PROPOSAL_END_TOOL_NAME}`);
            }
            if (!ctx || typeof ctx.executeTool !== "function") {
                return errResult(`${PROPOSAL_WRAP_TOOL_NAME} 未执行: 当前环境不支持嵌套调用工具`);
            }
            let args: Record<string, unknown> = {};
            if (params?.args !== undefined) {
                if (typeof params.args !== "object" || params.args === null || Array.isArray(params.args)) {
                    return errResult(`${PROPOSAL_WRAP_TOOL_NAME} 未执行: args 必须是对象`);
                }
                const copy: Record<string, unknown> = {};
                for (const [k, v] of Object.entries(params.args)) copy[k] = v;
                args = copy;
            }
            const rawDesc = params?.proposalDescription;
            const description =
                typeof rawDesc === "string" && rawDesc.trim() ? rawDesc.trim() : null;

            wrapperDescriptions.set(toolCallId, description);
            let outcome: Awaited<ReturnType<ExtensionToolContext["executeTool"]>>;
            try {
                outcome = await ctx.executeTool(target, args, { signal });
            } finally {
                wrapperDescriptions.delete(toolCallId);
            }
            const inner = outcome.result;
            const isError = outcome.isError === true || inner.isError === true;
            const content = Array.isArray(inner.content) ? [...inner.content] : [];
            return {
                content,
                details: {
                    wrappedTool: target,
                    innerIsError: isError,
                    innerDetails: inner.details ?? null,
                    wrapperText: null,
                    proposalDescription: description,
                },
                ...(isError ? { isError: true } : {}),
            };
        },
    });

    pi.registerTool({
        ...IN_PI_PROPOSAL_END_META,
        promptSnippet: `${PROPOSAL_END_TOOL_NAME}: end proposal monitoring (optional pause=true to stop the turn)`,
        promptGuidelines: [
            `结束提案监控时直接调用 ${PROPOSAL_END_TOOL_NAME}；不要用 ${PROPOSAL_WRAP_TOOL_NAME} 包装它。`,
            `可选参数 pause：true 时结束后停下本轮，不再请求下一轮模型；默认 false 继续。`,
            `结束瞬间会回退工作区并进入逐帧审核，全部审核结束后才返回结果；审核期间 AI 修改工作区会导致未决策帧全部未通过。`,
        ],
        parameters: Type.Object({
            pause: Type.Optional(
                Type.Boolean({
                    description: "结束后是否暂停本轮（true=工具结果写入后不再请求下一轮模型；默认 false）",
                }),
            ),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            const pause = params && typeof params === "object" && Object.getOwnPropertyDescriptor(params, "pause")?.value === true;
            if (!active) return errResult("当前不在提案监控模式中，无法结束");
            const current = active;
            if (!current.startCommit) return errResult("结束提案监控失败：缺少起始基线提交");
            try {
                await captureDraftSnapshot(current.workspaceRoot, { toolName: PROPOSAL_END_TOOL_NAME });
                const endCommit = await readDraftHead(current.workspaceRoot);
                if (!endCommit) return errResult("结束提案监控失败：读不到草稿提交");
                if (endCommit !== current.startCommit) {
                    await createDraftProposalRef(current.workspaceRoot, current.takeId, endCommit);
                    const restored = await restoreDraftSnapshot(current.workspaceRoot, endCommit, current.startCommit);
                    if (!restored.ok) {
                        await deleteDraftProposalRef(current.workspaceRoot, current.takeId).catch(() => {});
                        return errResult(`结束提案监控失败：无法回退工作区（${restored.error ?? "未知错误"}）`);
                    }
                    await setDraftHead(current.workspaceRoot, current.startCommit);
                }
                active = null;
                const hasFrames = endCommit !== current.startCommit;
                setStatusState(ctx, hasFrames ? "take_review" : "idle", hasFrames ? current.takeId : null);
                const entry: ProposalTakeEntry = {
                    version: 1,
                    takeId: current.takeId,
                    phase: "end",
                    at: Date.now(),
                    workspaceRoot: current.workspaceRoot,
                    startCommit: current.startCommit,
                    endCommit,
                };
                pi.appendEntry(PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE, entry);
                return {
                    content: [
                        {
                            type: "text",
                            text:
                                `提案监控模式已结束（${current.takeId}）。` +
                                "工作区已回退到基线，等待用户在 VS Code 中逐帧审核；审核结论会在全部审核结束后返回。",
                        },
                    ],
                    details: { takeId: current.takeId, startCommit: current.startCommit, endCommit },
                    ...(pause ? { terminate: true } : {}),
                };
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                console.error("pi-bridge-vs: end proposal failed:", err);
                return errResult(`结束提案监控失败：${msg}`);
            }
        },
    });

    return {
        descriptionForResult: (event) => lookupDescription(event.parentToolCallId),
        isProposalActive: () => active !== null,
        markSingleProposal: (proposalId, ctx) => {
            if (statusState.state === "monitoring") return; // 监控中仍显示监控状态
            setStatusState(ctx, "single_review", proposalId);
        },
        resolveSingleDecision: (proposalId, ctx) => {
            if (statusState.state !== "single_review" || statusState.id !== proposalId) return;
            setStatusState(ctx, "idle");
        },
        resolveTakeReview: (takeId, ctx) => {
            if (statusState.state !== "take_review" || statusState.id !== takeId) return;
            setStatusState(ctx, "idle");
        },
        resetState: () => {
            active = null;
            wrapperDescriptions.clear();
            statusState = { state: "idle", id: null };
        },
    };
}
