/**
 * proposal-session - 从 pi 会话 JSONL 里恢复待审提案
 *
 * 提案天然跟会话绑定：
 *   · in-pi 的 pi.appendEntry("vs-proposal", payload) → type=custom / customType=vs-proposal
 *   · 用户决定后 pi.sendMessage(...) → type=custom_message / customType=vs-proposal-decision / details=ProposalDecision
 * 只沿当前活跃路径（parentId 链）找最新提案与是否已有对应决定；不另存副本。
 */
import { readFileSync } from "node:fs";
import {
    PROPOSAL_DECISION_CUSTOM_TYPE,
    PROPOSAL_ENTRY_CUSTOM_TYPE,
    parseProposalDecision,
    parseProposalPayload,
    type ProposalPayload,
} from "./proposal.js";
import {
    PROPOSAL_REVIEW_CUSTOM_TYPE,
    PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE,
    parseProposalReviewResult,
    parseProposalTakeEntry,
    type ProposalTakeEntry,
} from "./proposal-take.js";

interface RawNode {
    rec: Record<string, unknown>;
    id: string;
    parentId: string | null | undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function prop(obj: Record<string, unknown>, key: string): unknown {
    return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

/** 取活跃路径上的记录（最后一条带 id 的记录为叶子，沿 parentId 回溯） */
function activeRecords(raw: string): Record<string, unknown>[] {
    const records: Record<string, unknown>[] = [];
    const nodes: RawNode[] = [];
    for (const line of raw.split("\n")) {
        const text = line.trim();
        if (!text) continue;
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch {
            continue;
        }
        const rec = asRecord(parsed);
        if (!rec) continue;
        records.push(rec);
        const id = prop(rec, "id");
        if (typeof id === "string" && id) {
            const pid = prop(rec, "parentId");
            nodes.push({
                rec,
                id,
                parentId: typeof pid === "string" || pid === null ? pid : undefined,
            });
        }
    }
    if (nodes.length === 0) return records;
    const hasParentLink = nodes.some((n) => typeof n.parentId === "string" && n.parentId);
    if (!hasParentLink) return records;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const out: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let cur: RawNode | undefined = nodes[nodes.length - 1];
    while (cur) {
        if (seen.has(cur.id)) break;
        seen.add(cur.id);
        out.push(cur.rec);
        const parent: string | null | undefined = cur.parentId;
        cur = typeof parent === "string" && parent ? byId.get(parent) : undefined;
    }
    out.reverse();
    return out;
}

/** 从会话 JSONL 文本提取当前活跃路径上的待审提案（没有/已决定 → null） */
export function pendingProposalFromSessionText(raw: string): ProposalPayload | null {
    let latest: ProposalPayload | null = null;
    const decided = new Set<string>();
    for (const rec of activeRecords(raw)) {
        if (prop(rec, "type") === "custom" && prop(rec, "customType") === PROPOSAL_ENTRY_CUSTOM_TYPE) {
            const payload = parseProposalPayload(prop(rec, "data"));
            if (payload) latest = payload;
            continue;
        }
        if (
            prop(rec, "type") === "custom_message" &&
            prop(rec, "customType") === PROPOSAL_DECISION_CUSTOM_TYPE
        ) {
            const decision = parseProposalDecision(prop(rec, "details"));
            if (decision) decided.add(decision.proposalId);
        }
    }
    return latest && !decided.has(latest.proposalId) ? latest : null;
}

/** 读会话文件恢复待审提案；文件不存在/坏数据返回 null */
export function readPendingProposal(sessionPath: string): ProposalPayload | null {
    let raw: string;
    try {
        raw = readFileSync(sessionPath, "utf8");
    } catch {
        return null;
    }
    return pendingProposalFromSessionText(raw);
}

/** 从会话 JSONL 提取当前活跃路径上最新未出审核结果的提案监控结束条目 */
export function pendingTakeFromSessionText(raw: string): ProposalTakeEntry | null {
    let latestEnd: ProposalTakeEntry | null = null;
    const resolved = new Set<string>();
    for (const rec of activeRecords(raw)) {
        if (prop(rec, "type") === "custom" && prop(rec, "customType") === PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE) {
            const entry = parseProposalTakeEntry(prop(rec, "data"));
            if (entry?.phase === "end") latestEnd = entry;
            continue;
        }
        if (
            prop(rec, "type") === "custom_message" &&
            prop(rec, "customType") === PROPOSAL_REVIEW_CUSTOM_TYPE
        ) {
            const result = parseProposalReviewResult(prop(rec, "details"));
            if (result) resolved.add(result.takeId);
        }
    }
    return latestEnd && !resolved.has(latestEnd.takeId) ? latestEnd : null;
}

export function readPendingTake(sessionPath: string): ProposalTakeEntry | null {
    let raw: string;
    try {
        raw = readFileSync(sessionPath, "utf8");
    } catch {
        return null;
    }
    return pendingTakeFromSessionText(raw);
}
