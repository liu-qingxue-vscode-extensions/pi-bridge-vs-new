/**
 * proposal-take - 提案录制/监控片段（start/end）的工具名与会话条目契约
 */
export const PROPOSAL_START_TOOL_NAME = "vs_proposal_start";
export const PROPOSAL_WRAP_TOOL_NAME = "vs_proposal_wrap";
export const PROPOSAL_END_TOOL_NAME = "vs_proposal_end";

/** 写入 pi 会话 JSONL 的 custom entry 类型 */
export const PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE = "vs-proposal-take";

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
