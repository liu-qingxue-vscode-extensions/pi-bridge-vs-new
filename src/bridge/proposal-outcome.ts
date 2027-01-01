/**
 * proposal-outcome - 从提案决定/审核结果自定义消息里提取工具块着色结果
 *
 * 只关心“结果形态”：待审核由前端默认灰色；已决定后映射为 通过/拒绝/半通过。
 * 纯函数，无 Node 依赖，宿主与 webview 共用。
 */
export type ProposalOutcome = "pending" | "approved" | "rejected" | "partial";
export type DecidedProposalOutcome = Exclude<ProposalOutcome, "pending">;

export interface ProposalOutcomeEvent {
    kind: "single" | "take";
    id: string;
    outcome: DecidedProposalOutcome;
}

function field(obj: unknown, key: string): unknown {
    if (!obj || typeof obj !== "object") return undefined;
    return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

/** 自定义消息 customType → 工具块着色事件；无关/非法返回 null */
export function parseProposalOutcomeCustom(customType: unknown, details: unknown): ProposalOutcomeEvent | null {
    if (customType === "vs-proposal-decision") {
        const proposalId = field(details, "proposalId");
        const decision = field(details, "decision");
        if (typeof proposalId !== "string" || !proposalId) return null;
        if (decision !== "accepted" && decision !== "rejected") return null;
        return {
            kind: "single",
            id: proposalId,
            outcome: decision === "accepted" ? "approved" : "rejected",
        };
    }
    if (customType === "vs-proposal-review-result") {
        const takeId = field(details, "takeId");
        const status = field(details, "status");
        const approvedFrames = field(details, "approvedFrames");
        if (typeof takeId !== "string" || !takeId) return null;
        if (status !== "approved" && status !== "rejected" && status !== "aborted") return null;
        if (typeof approvedFrames !== "number" || !Number.isInteger(approvedFrames) || approvedFrames < 0) {
            return null;
        }
        const outcome: DecidedProposalOutcome =
            status === "approved" ? "approved" : approvedFrames > 0 ? "partial" : "rejected";
        return { kind: "take", id: takeId, outcome };
    }
    return null;
}
