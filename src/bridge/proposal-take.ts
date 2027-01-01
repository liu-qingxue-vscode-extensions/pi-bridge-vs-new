/**
 * proposal-take - 提案录制/监控片段（start/end）的工具名与会话条目契约
 */
export const PROPOSAL_START_TOOL_NAME = "vs_proposal_start";
export const PROPOSAL_WRAP_TOOL_NAME = "vs_proposal_wrap";
export const PROPOSAL_END_TOOL_NAME = "vs_proposal_end";

export {
    PROPOSAL_STATUS_KEY,
    PROPOSAL_STATUS_MONITORING_TEXT,
    PROPOSAL_STATUS_TEXT,
} from "./proposal-status.js";

/** 写入 pi 会话 JSONL 的 custom entry 类型 */
export const PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE = "vs-proposal-take";
export const PROPOSAL_RESET_ENTRY_CUSTOM_TYPE = "vs-proposal-reset";

export interface ProposalResetEntry {
    version: 1;
    at: number;
    workspaceRoot: string;
}

export interface ProposalTakeEntry {
    version: 1;
    takeId: string;
    phase: "start" | "end";
    at: number;
    workspaceRoot: string;
    startCommit: string | null;
    /** 仅 end 阶段写入 */
    endCommit?: string | null;
}

/** 审核结果 custom message 类型 / 宿主→in-pi 内部 prompt 前缀 */
export const PROPOSAL_REVIEW_CUSTOM_TYPE = "vs-proposal-review-result";
export const PROPOSAL_REVIEW_INTERNAL_PREFIX = "pi-bridge-internal:proposal-review ";

export type ProposalReviewStatus = "approved" | "rejected" | "aborted";
export type ProposalReviewReason =
    | "all_approved"
    | "user_rejected"
    | "workspace_conflict"
    | "ai_modified"
    | "superseded"
    | "cancelled"
    | "interrupted"
    | "reset"
    | "repo_error";

export interface ProposalReviewResult {
    takeId: string;
    status: ProposalReviewStatus;
    reason: ProposalReviewReason;
    totalFrames: number;
    approvedFrames: number;
    rejectedFrames: number;
    /** 1-based；从哪一帧起被拒绝/失败；null 表示没有未通过帧 */
    rejectedFrom: number | null;
    lastDecidedCommit: string | null;
    alignmentCommit: string | null;
    detail: string | null;
    at: number;
}

export interface ProposalReviewRequest {
    result: ProposalReviewResult;
    requestModel: boolean;
}

function field(obj: unknown, key: string): unknown {
    if (!obj || typeof obj !== "object") return undefined;
    return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

function parseStatus(v: unknown): ProposalReviewStatus | null {
    return v === "approved" || v === "rejected" || v === "aborted" ? v : null;
}

function parseReason(v: unknown): ProposalReviewReason | null {
    const all: ProposalReviewReason[] = [
        "all_approved",
        "user_rejected",
        "workspace_conflict",
        "ai_modified",
        "superseded",
        "cancelled",
        "interrupted",
        "reset",
        "repo_error",
    ];
    return typeof v === "string" && (all as string[]).includes(v) ? (v as ProposalReviewReason) : null;
}

export function parseProposalReviewResult(value: unknown): ProposalReviewResult | null {
    const takeId = field(value, "takeId");
    const status = parseStatus(field(value, "status"));
    const reason = parseReason(field(value, "reason"));
    const totalFrames = field(value, "totalFrames");
    const approvedFrames = field(value, "approvedFrames");
    const rejectedFrames = field(value, "rejectedFrames");
    const rejectedFrom = field(value, "rejectedFrom");
    const lastDecidedCommit = field(value, "lastDecidedCommit");
    const alignmentCommit = field(value, "alignmentCommit");
    const detail = field(value, "detail");
    const at = field(value, "at");
    if (typeof takeId !== "string" || !takeId) return null;
    if (!status || !reason) return null;
    if (typeof totalFrames !== "number" || !Number.isInteger(totalFrames) || totalFrames < 0) return null;
    if (typeof approvedFrames !== "number" || !Number.isInteger(approvedFrames) || approvedFrames < 0) return null;
    if (typeof rejectedFrames !== "number" || !Number.isInteger(rejectedFrames) || rejectedFrames < 0) return null;
    if (
        rejectedFrom !== null &&
        (typeof rejectedFrom !== "number" || !Number.isInteger(rejectedFrom) || rejectedFrom < 1)
    ) {
        return null;
    }
    const commitOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
    if (lastDecidedCommit !== null && typeof lastDecidedCommit !== "string") return null;
    if (alignmentCommit !== null && typeof alignmentCommit !== "string") return null;
    if (detail !== null && typeof detail !== "string") return null;
    if (typeof at !== "number" || !Number.isFinite(at)) return null;
    return {
        takeId,
        status,
        reason,
        totalFrames,
        approvedFrames,
        rejectedFrames,
        rejectedFrom: typeof rejectedFrom === "number" ? rejectedFrom : null,
        lastDecidedCommit: commitOrNull(lastDecidedCommit),
        alignmentCommit: commitOrNull(alignmentCommit),
        detail: typeof detail === "string" ? detail : null,
        at,
    };
}

export function parseProposalReviewRequest(value: unknown): ProposalReviewRequest | null {
    let obj: unknown = value;
    if (typeof value === "string") {
        try {
            obj = JSON.parse(value);
        } catch {
            return null;
        }
    }
    const requestModel = field(obj, "requestModel");
    if (typeof requestModel !== "boolean") return null;
    const result = parseProposalReviewResult(field(obj, "result"));
    if (!result) return null;
    return { result, requestModel };
}

/** 生成给 AI 看的审核结果文本 */
export function formatProposalReviewResult(r: ProposalReviewResult): string {
    const counts = `已通过 ${r.approvedFrames}/${r.totalFrames} 帧，未通过 ${r.rejectedFrames} 帧。`;
    let head = "";
    if (r.status === "approved") {
        head = `提案监控审核结束：全部通过（${r.totalFrames}/${r.totalFrames} 个小提案已应用到工作区）。`;
    } else if (r.status === "rejected") {
        const from = r.rejectedFrom ?? 1;
        head = `提案监控审核结束：第 ${from} 个小提案被用户拒绝，从第 ${from} 帧起后续全部未通过/撤销。`;
    } else {
        switch (r.reason) {
            case "workspace_conflict":
                head =
                    `提案监控审核中止：工作区内容变化导致第 ${r.rejectedFrom ?? 1} 个小提案无法应用，` +
                    "从该帧起后续全部未通过。";
                break;
            case "ai_modified":
                head =
                    "提案监控审核中止：审核期间检测到 AI 工具修改了工作区，剩余未决策提案全部未通过/作废；" +
                    "该修改按普通流程保留。";
                break;
            case "superseded":
                head = "提案监控审核中止：本提案被新的提案顶掉，剩余未决策帧全部自动拒绝。";
                break;
            case "cancelled":
                head = "提案监控审核中止：用户取消了审核，剩余未决策帧全部未通过。";
                break;
            case "interrupted":
                head = "提案监控审核中止：审核被中断，剩余未决策帧全部未通过。";
                break;
            case "reset":
                head = "提案监控审核中止：草稿仓库已被重置，当前审核中断，剩余未决策帧全部未通过。";
                break;
            default:
                head = "提案监控审核中止：发生内部错误，剩余未决策帧全部未通过。";
                break;
        }
    }
    const lines = [`[提案监控审核结果]`, `ID: ${r.takeId}`, head, counts];
    if (r.detail) lines.push(`详情: ${r.detail}`);
    if (r.alignmentCommit) lines.push(`对齐提交: ${r.alignmentCommit.slice(0, 12)}`);
    return lines.join("\n");
}

export function parseProposalTakeEntry(value: unknown): ProposalTakeEntry | null {
    const version = field(value, "version");
    const takeId = field(value, "takeId");
    const phase = field(value, "phase");
    const at = field(value, "at");
    const workspaceRoot = field(value, "workspaceRoot");
    const startCommit = field(value, "startCommit");
    const endCommit = field(value, "endCommit");
    if (version !== 1) return null;
    if (typeof takeId !== "string" || !takeId) return null;
    if (phase !== "start" && phase !== "end") return null;
    if (typeof at !== "number" || !Number.isFinite(at)) return null;
    if (typeof workspaceRoot !== "string" || !workspaceRoot) return null;
    if (startCommit !== null && typeof startCommit !== "string") return null;
    if (endCommit !== undefined && endCommit !== null && typeof endCommit !== "string") return null;
    return {
        version: 1,
        takeId,
        phase,
        at,
        workspaceRoot,
        startCommit: typeof startCommit === "string" ? startCommit : null,
        ...(phase === "end" ? { endCommit: typeof endCommit === "string" ? endCommit : null } : {}),
    };
}
