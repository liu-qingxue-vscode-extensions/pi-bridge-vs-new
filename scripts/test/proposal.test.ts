/**
 * 单提案纯逻辑测试：行级草稿校验 / 哈希未变才可应用 / diff / 内部工具名
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    applyProposal,
    buildDiff,
    hashText,
    makeProposalDraft,
    parseProposalPayload,
    PROPOSE_TOOL_NAME,
    PROPOSAL_DECISION_CUSTOM_TYPE,
    PROPOSAL_DECISION_INTERNAL_PREFIX,
    formatProposalDecision,
    parseProposalDecisionRequest,
    type ProposalPayload,
} from "../../src/bridge/proposal.js";

function draftOf(raw: string, overrides: Partial<Parameters<typeof makeProposalDraft>[0]> = {}): ProposalPayload {
    const r = makeProposalDraft({
        proposalId: "p-1",
        file: "src/a.ts",
        startLine: 2,
        endLine: 2,
        newText: "const y = 2;",
        explanation: "改成 y",
        raw,
        at: 100,
        ...overrides,
    });
    if (!r.ok) throw new Error(`期望草稿合法: ${r.error}`);
    return r.proposal;
}

test("makeProposalDraft: 校验行范围/解释/文件名, 生成 oldText 与哈希", () => {
    const raw = "line1\nline2\nline3\n";
    const p = draftOf(raw);
    assert.equal(p.oldText, "line2");
    assert.equal(p.startLine, 2);
    assert.equal(p.endLine, 2);
    assert.equal(p.baseHash, hashText(raw));
    assert.equal(hashText("a\r\nb"), hashText("a\nb"), "哈希忽略 CRLF/LF");

    const badLine = makeProposalDraft({
        proposalId: "p",
        file: "a.ts",
        startLine: 5,
        newText: "",
        explanation: "x",
        raw,
        at: 1,
    });
    assert.equal(badLine.ok, false);

    const noExplain = makeProposalDraft({
        proposalId: "p",
        file: "a.ts",
        startLine: 1,
        newText: "x",
        explanation: "   ",
        raw,
        at: 1,
    });
    assert.equal(noExplain.ok, false);

    const noFile = makeProposalDraft({
        proposalId: "p",
        file: "",
        startLine: 1,
        newText: "x",
        explanation: "why",
        raw,
        at: 1,
    });
    assert.equal(noFile.ok, false);
});

test("applyProposal: 替换/删除行, 保留原有换行符与末尾换行", () => {
    const raw = "a\nb\nc\n";
    const p = draftOf(raw, { startLine: 2, endLine: 2, newText: "X\nY" });
    const r = applyProposal(raw, p);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.text, "a\nX\nY\nc\n");

    const crlf = "a\r\nb\r\nc\r\n";
    const p2 = draftOf(crlf, { startLine: 2, endLine: 2, newText: "Z" });
    const r2 = applyProposal(crlf, p2);
    assert.equal(r2.ok, true);
    if (r2.ok) assert.equal(r2.text, "a\r\nZ\r\nc\r\n");

    const del = draftOf(raw, { startLine: 1, endLine: 2, newText: "" });
    const r3 = applyProposal(raw, del);
    assert.equal(r3.ok, true);
    if (r3.ok) assert.equal(r3.text, "c\n");

    // 末尾带换行的 newText 不额外造空行
    const p4 = draftOf(raw, { startLine: 2, endLine: 2, newText: "X\n" });
    const r4 = applyProposal(raw, p4);
    assert.equal(r4.ok, true);
    if (r4.ok) assert.equal(r4.text, "a\nX\nc\n");
});

test("applyProposal: 文件在提案后被修改 → 明确失效, 不猜", () => {
    const raw = "a\nb\n";
    const p = draftOf(raw, { startLine: 2, endLine: 2, newText: "B" });
    const changed = "a\nb\nc\n";
    const r = applyProposal(changed, p);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /失效/);
});

test("parseProposalPayload: 运行时校验; 非法返回 null", () => {
    const p = draftOf("a\nb\n", { startLine: 2, endLine: 2, newText: "B" });
    assert.deepEqual(parseProposalPayload(p), p);
    assert.equal(parseProposalPayload(null), null);
    assert.equal(parseProposalPayload({ ...p, startLine: 0 }), null);
    assert.equal(parseProposalPayload({ ...p, baseHash: "" }), null);
});

test("create 提案：自动生成整文件草稿 / 解析 / diff / 决策格式", () => {
    const p = draftOf("", {
        mode: "create",
        file: "src/new.ts",
        startLine: undefined,
        endLine: undefined,
        newText: "export const x = 1;\n",
    });
    assert.equal(p.mode, "create");
    assert.equal(p.startLine, 1);
    assert.equal(p.endLine, 1);
    assert.equal(p.oldText, "");
    assert.equal(p.newText, "export const x = 1;\n");
    assert.equal(p.baseHash, hashText(p.newText));
    assert.deepEqual(parseProposalPayload(p), p);
    assert.equal(parseProposalPayload({ ...p, mode: "bad" }), null);
    assert.equal(applyProposal("", p).ok, false, "create 不能按行级 applyProposal");
    assert.deepEqual(buildDiff(p.oldText, p.newText), { removed: [], added: ["export const x = 1;"] });

    // 旧条目无 mode 时兼容为 edit
    const edit = draftOf("a\n");
    const legacy = { ...edit };
    delete (legacy as Partial<ProposalPayload>).mode;
    assert.equal(parseProposalPayload(legacy)?.mode, "edit");

    const rejected = formatProposalDecision({
        proposalId: "p-c",
        mode: "create",
        decision: "rejected",
        file: "src/new.ts",
        startLine: 1,
        endLine: 1,
        explanation: "新建",
        at: 1,
    });
    assert.match(rejected, /src\/new\.ts（新文件）/);
    assert.match(rejected, /新文件已删除/);
});

test("buildDiff 与提案工具名常量", () => {
    assert.deepEqual(buildDiff("old1\nold2", "new1\n"), { removed: ["old1", "old2"], added: ["new1"] });
    assert.deepEqual(buildDiff("", ""), { removed: [], added: [] });
    assert.equal(PROPOSE_TOOL_NAME, "vs_propose");
    assert.equal(PROPOSAL_DECISION_CUSTOM_TYPE, "vs-proposal-decision");
    assert.ok(PROPOSAL_DECISION_INTERNAL_PREFIX.length > 0);
});

test("提案决定请求：解析/格式化与非法输入校验", () => {
    const decision = {
        proposalId: "p-1",
        mode: "edit" as const,
        decision: "accepted" as const,
        file: "a.ts",
        startLine: 2,
        endLine: 3,
        explanation: "改两行",
        at: 123456,
    };
    const req = { decision, requestModel: true };
    assert.deepEqual(parseProposalDecisionRequest(req), req);
    assert.deepEqual(parseProposalDecisionRequest(JSON.stringify(req)), req);
    assert.equal(parseProposalDecisionRequest("not json"), null);
    assert.equal(parseProposalDecisionRequest({ ...req, requestModel: "yes" }), null);
    assert.equal(parseProposalDecisionRequest({ ...req, decision: { ...decision, decision: "maybe" } }), null);
    assert.equal(parseProposalDecisionRequest({ ...req, decision: { ...decision, endLine: 1 } }), null);

    const accepted = formatProposalDecision(decision);
    assert.match(accepted, /ID: p-1/);
    assert.match(accepted, /用户已接受提案（a\.ts:2-3）/);
    assert.match(accepted, /已按提案修改并保存/);
    assert.doesNotMatch(accepted, /改两行/, "决策消息不应重复说明内容");
    const rejected = formatProposalDecision({ ...decision, decision: "rejected", startLine: 2, endLine: 2 });
    assert.match(rejected, /ID: p-1/);
    assert.match(rejected, /用户已拒绝提案（a\.ts:2）/);
    assert.match(rejected, /文件未修改/);
    assert.doesNotMatch(rejected, /改两行/);
});
