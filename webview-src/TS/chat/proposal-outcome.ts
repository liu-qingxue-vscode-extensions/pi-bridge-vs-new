/**
 * proposal-outcome - 提案工具块的审核结果着色
 *
 * 工具块本身带 proposalKind/proposalId（来自工具 details）；自定义消息
 * vs-proposal-decision / vs-proposal-review-result 到达后更新对应工具块背景。
 * 映射同时按 key 记住，解决长快照分块渲染时自定义消息先于工具块渲染的顺序问题。
 */
import {
    parseProposalOutcomeCustom,
    type DecidedProposalOutcome,
    type ProposalOutcome,
} from "../../../src/bridge/proposal-outcome.js";

const outcomes = new Map<string, DecidedProposalOutcome>();

function keyOf(kind: string, id: string): string {
    return `${kind}:${id}`;
}

export function clearProposalOutcomes(): void {
    outcomes.clear();
}

export function getProposalOutcome(kind: string, id: string): ProposalOutcome {
    return outcomes.get(keyOf(kind, id)) ?? "pending";
}

function paintBubble(bubble: HTMLElement, outcome: ProposalOutcome): void {
    bubble.dataset.proposalOutcome = outcome;
}

/** 工具块渲染时调用：按 dataset 中的提案身份补上当前结果颜色 */
export function applyProposalOutcomeToBubble(bubble: HTMLElement): void {
    const kind = bubble.dataset.proposalKind;
    const id = bubble.dataset.proposalId;
    if (!kind || !id) return;
    paintBubble(bubble, getProposalOutcome(kind, id));
}

/** 自定义消息到达时调用：记录结果并刷新已有工具块（后续渲染的工具块会自行读取） */
export function consumeProposalOutcomeCustom(customType: unknown, details: unknown): void {
    const ev = parseProposalOutcomeCustom(customType, details);
    if (!ev) return;
    outcomes.set(keyOf(ev.kind, ev.id), ev.outcome);
    const bubbles = document.querySelectorAll<HTMLElement>(".bubble.tool[data-proposal-kind]");
    for (const bubble of bubbles) {
        if (bubble.dataset.proposalKind !== ev.kind || bubble.dataset.proposalId !== ev.id) continue;
        paintBubble(bubble, ev.outcome);
    }
}
