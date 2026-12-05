export interface ProposalItem {
    proposalId: string;
    file: string;
    startLine?: number;
    endLine?: number;
    status: "pending" | "accepted" | "rejected";
    invalid?: string;
}