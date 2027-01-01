/**
 * 提案工具块着色规则：单提案决定 / 多轮提案审核结果 → 工具块结果形态
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProposalOutcomeCustom } from "../../src/bridge/proposal-outcome.js";
import { PROPOSAL_DECISION_CUSTOM_TYPE } from "../../src/bridge/proposal.js";
import { PROPOSAL_REVIEW_CUSTOM_TYPE } from "../../src/bridge/proposal-take.js";
import { customMessagePatch } from "../../src/bridge/format-backend.js";

test("单提案决定：accepted→approved, rejected→rejected；非法忽略", () => {
    assert.equal(PROPOSAL_DECISION_CUSTOM_TYPE, "vs-proposal-decision");
    assert.deepEqual(
        parseProposalOutcomeCustom(PROPOSAL_DECISION_CUSTOM_TYPE, { proposalId: "p1", decision: "accepted" }),
        { kind: "single", id: "p1", outcome: "approved" },
    );
    assert.deepEqual(
        parseProposalOutcomeCustom(PROPOSAL_DECISION_CUSTOM_TYPE, { proposalId: "p1", decision: "rejected" }),
        { kind: "single", id: "p1", outcome: "rejected" },
    );
    assert.equal(parseProposalOutcomeCustom(PROPOSAL_DECISION_CUSTOM_TYPE, { proposalId: "", decision: "accepted" }), null);
    assert.equal(parseProposalOutcomeCustom(PROPOSAL_DECISION_CUSTOM_TYPE, { proposalId: "p1", decision: "maybe" }), null);
});

test("多轮审核结果：全部通过绿 / 无通过拒绝红 / 有通过未全过黄", () => {
    assert.equal(PROPOSAL_REVIEW_CUSTOM_TYPE, "vs-proposal-review-result");
    assert.deepEqual(
        parseProposalOutcomeCustom(PROPOSAL_REVIEW_CUSTOM_TYPE, {
            takeId: "t1",
            status: "approved",
            approvedFrames: 2,
            rejectedFrames: 0,
        }),
        { kind: "take", id: "t1", outcome: "approved" },
    );
    assert.deepEqual(
        parseProposalOutcomeCustom(PROPOSAL_REVIEW_CUSTOM_TYPE, {
            takeId: "t1",
            status: "rejected",
            approvedFrames: 0,
            rejectedFrames: 2,
        }),
        { kind: "take", id: "t1", outcome: "rejected" },
    );
    assert.deepEqual(
        parseProposalOutcomeCustom(PROPOSAL_REVIEW_CUSTOM_TYPE, {
            takeId: "t1",
            status: "rejected",
            approvedFrames: 1,
            rejectedFrames: 1,
        }),
        { kind: "take", id: "t1", outcome: "partial" },
    );
    assert.deepEqual(
        parseProposalOutcomeCustom(PROPOSAL_REVIEW_CUSTOM_TYPE, {
            takeId: "t1",
            status: "aborted",
            approvedFrames: 1,
            rejectedFrames: 2,
        }),
        { kind: "take", id: "t1", outcome: "partial" },
    );
    assert.deepEqual(
        parseProposalOutcomeCustom(PROPOSAL_REVIEW_CUSTOM_TYPE, {
            takeId: "t1",
            status: "aborted",
            approvedFrames: 0,
            rejectedFrames: 2,
        }),
        { kind: "take", id: "t1", outcome: "rejected" },
    );
    assert.equal(parseProposalOutcomeCustom(PROPOSAL_REVIEW_CUSTOM_TYPE, { takeId: "t1", status: "approved" }), null);
    assert.equal(parseProposalOutcomeCustom("other", {}), null);
});

test("customMessagePatch 透传 customDetails，未提供时不增加字段", () => {
    const details = { proposalId: "p1", decision: "accepted" };
    const withDetails = customMessagePatch({
        customType: "vs-proposal-decision",
        content: "已接受",
        display: true,
        details,
    });
    assert.ok(withDetails && "customData" in withDetails);
    assert.deepEqual(withDetails.customData.customDetails, details);

    const noDetails = customMessagePatch({
        customType: "vs-proposal-decision",
        content: "已接受",
        display: true,
    });
    assert.ok(noDetails && "customData" in noDetails);
    assert.equal("customDetails" in noDetails.customData, false);
});
