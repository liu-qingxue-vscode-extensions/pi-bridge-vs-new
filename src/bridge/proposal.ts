/**
 * proposal - 单提案的纯逻辑（不依赖 VS Code、不落盘）
 *
 * [模型]
 *   提案是"行级替换"：给定文件的一段 1-based 行范围 + 替换后的整段文本。
 *   落盘只带两样东西：创建时的整文件内容哈希（判断文件有没有被改过）+ 被替换的原文。
 *   接受时只在"当前文件内容哈希 == 创建时哈希"的前提下精确写入，否则判失效。
 *
 * [为什么不落盘 / 不做快照]
 *   提案是当场消费的短命对象；快照与持久化属于以后"讲解剧本"那一块。
 */
import { createHash } from "node:crypto";

/** 宿主与 in-pi 约定的会话条目 customType（只作为事件通道，不是持久化文件） */
export const PROPOSAL_ENTRY_CUSTOM_TYPE = "vs-proposal";
/** 模型直接调用的单提案工具名（旧名 vs_propose_single） */
export const PROPOSE_TOOL_NAME = "vs_propose_single";

/** 提案类型：edit=修改现有文件；create=新建文件（newText 为完整内容） */
export type ProposalMode = "edit" | "create";
/** 编辑现有文件的定位方式：range=行范围；text=唯一原文片段 */
export type ProposalLocate = "range" | "text";

export interface ProposalPayload {
    proposalId: string;
    mode: ProposalMode;
    locate: ProposalLocate;
    /** 相对于工作区根目录的文件路径 */
    file: string;
    /** 1-based，两端包含（create 模式固定为 1/1；text 模式为匹配片段覆盖的行范围） */
    startLine: number;
    endLine: number;
    /** 被替换的原文（LF 归一化；create 模式为空串；text 模式为唯一匹配到的片段） */
    oldText: string;
    /** 替换后的整段文本（LF 归一化；create 模式为完整文件内容） */
    newText: string;
    explanation: string;
    /** 创建时整个文件的哈希（LF 归一化后 sha256；create 为新内容哈希） */
    baseHash: string;
    at: number;
}

export interface ProposalDraftInput {
    proposalId: string;
    mode?: ProposalMode;
    locate?: ProposalLocate;
    file: string;
    startLine?: number;
    endLine?: number;
    /** locate=text 时的原文片段（全文件必须唯一匹配） */
    oldText?: string;
    newText: string;
    explanation: string;
    /** 创建那一刻读到的文件全文（create 模式不需要） */
    raw?: string;
    at: number;
}

export type DraftResult =
    | { ok: true; proposal: ProposalPayload }
    | { ok: false; error: string };

export type ApplyResult =
    | { ok: true; text: string }
    | { ok: false; error: string };

function field(obj: unknown, key: string): unknown {
    if (!obj || typeof obj !== "object") return undefined;
    return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

/** 统一成 LF（用于哈希/比较/展示） */
export function normalizeLf(s: string): string {
    return s.replace(/\r\n/g, "\n");
}

/** 文件内容哈希（忽略 CRLF/LF 差异） */
export function hashText(s: string): string {
    return createHash("sha256").update(normalizeLf(s), "utf8").digest("hex");
}

export type TextLocateResult =
    | { ok: true; index: number; length: number; startLine: number; endLine: number; matched: string }
    | { ok: false; error: string };

/** 按原文片段定位（LF 归一化后精确匹配，必须全文件唯一） */
export function locateProposalText(raw: string, oldText: string): TextLocateResult {
    const needle = normalizeLf(oldText);
    if (!needle.trim()) return { ok: false, error: "oldText 不能为空（定位原文片段必须非空）" };
    const norm = normalizeLf(raw);
    const first = norm.indexOf(needle);
    if (first < 0) {
        return {
            ok: false,
            error: "在文件里找不到 oldText（注意缩进、空行和内容必须与文件完全一致）",
        };
    }
    let count = 1;
    let i = norm.indexOf(needle, first + 1);
    while (i >= 0) {
        count++;
        i = norm.indexOf(needle, i + 1);
    }
    if (count > 1) {
        return {
            ok: false,
            error: `oldText 在文件里匹配到 ${count} 处，无法确定改哪一处；请带上更多上下文使其唯一`,
        };
    }
    const before = norm.slice(0, first);
    const startLine = before.split("\n").length;
    const matchedLines = needle.endsWith("\n") ? needle.slice(0, -1).split("\n") : needle.split("\n");
    const endLine = startLine + Math.max(0, matchedLines.length - 1);
    return { ok: true, index: first, length: needle.length, startLine, endLine, matched: needle };
}

/**
 * 校验并生成一份提案草稿
 *   校验在 pi 工具内当场做 → 失败直接返回给模型，不会在编辑器里闪一下再消失
 */
export function makeProposalDraft(input: ProposalDraftInput): DraftResult {
    const file = input.file.trim();
    if (!file) return { ok: false, error: "file 不能为空" };
    const explanation = input.explanation.trim();
    if (!explanation) return { ok: false, error: "explanation 不能为空（必须告诉用户为什么这么改）" };

    if (input.mode === "create") {
        const newText = normalizeLf(input.newText ?? "");
        return {
            ok: true,
            proposal: {
                proposalId: input.proposalId,
                mode: "create",
                locate: "range",
                file,
                startLine: 1,
                endLine: 1,
                oldText: "",
                newText,
                explanation,
                baseHash: hashText(newText),
                at: input.at,
            },
        };
    }
    if (typeof input.raw !== "string") return { ok: false, error: "raw 不能为空" };

    if (input.locate === "text") {
        const oldInput = typeof input.oldText === "string" ? input.oldText : "";
        const loc = locateProposalText(input.raw, oldInput);
        if (!loc.ok) return { ok: false, error: loc.error };
        return {
            ok: true,
            proposal: {
                proposalId: input.proposalId,
                mode: "edit",
                locate: "text",
                file,
                startLine: loc.startLine,
                endLine: loc.endLine,
                oldText: loc.matched,
                newText: normalizeLf(input.newText ?? ""),
                explanation,
                baseHash: hashText(input.raw),
                at: input.at,
            },
        };
    }

    if (input.oldText !== undefined) {
        return { ok: false, error: "locate=range 时不要提供 oldText；请二选一" };
    }
    const lines = normalizeLf(input.raw).split("\n");
    const startLine = input.startLine;
    const endLine = input.endLine ?? input.startLine;
    if (
        typeof startLine !== "number" ||
        !Number.isInteger(startLine) ||
        typeof endLine !== "number" ||
        !Number.isInteger(endLine)
    ) {
        return { ok: false, error: "startLine / endLine 必须是整数行号（1-based）" };
    }
    if (startLine < 1 || endLine < startLine) {
        return { ok: false, error: `行号范围不合法: ${startLine}-${endLine}（应为 1 <= startLine <= endLine）` };
    }
    if (endLine > lines.length) {
        return { ok: false, error: `行号越界: ${startLine}-${endLine}，文件共 ${lines.length} 行` };
    }

    const oldText = lines.slice(startLine - 1, endLine).join("\n");
    return {
        ok: true,
        proposal: {
            proposalId: input.proposalId,
            mode: "edit",
            locate: "range",
            file,
            startLine,
            endLine,
            oldText,
            newText: normalizeLf(input.newText ?? ""),
            explanation,
            baseHash: hashText(input.raw),
            at: input.at,
        },
    };
}

function parseMode(value: unknown): ProposalMode | null {
    if (value === undefined) return "edit";
    return value === "edit" || value === "create" ? value : null;
}

function parseLocate(value: unknown): ProposalLocate | null {
    if (value === undefined) return "range";
    return value === "range" || value === "text" ? value : null;
}

/** 运行时校验：把 entry.data(unknown) 收窄成 ProposalPayload；不合法返回 null */
export function parseProposalPayload(value: unknown): ProposalPayload | null {
    const proposalId = field(value, "proposalId");
    const mode = parseMode(field(value, "mode"));
    if (!mode) return null;
    const locate = parseLocate(field(value, "locate"));
    if (!locate) return null;
    const file = field(value, "file");
    const startLine = field(value, "startLine");
    const endLine = field(value, "endLine");
    const oldText = field(value, "oldText");
    const newText = field(value, "newText");
    const explanation = field(value, "explanation");
    const baseHash = field(value, "baseHash");
    const at = field(value, "at");
    if (typeof proposalId !== "string" || !proposalId) return null;
    if (typeof file !== "string" || !file) return null;
    if (typeof startLine !== "number" || !Number.isInteger(startLine) || startLine < 1) return null;
    if (typeof endLine !== "number" || !Number.isInteger(endLine) || endLine < startLine) return null;
    if (typeof oldText !== "string") return null;
    if (typeof newText !== "string") return null;
    if (typeof explanation !== "string") return null;
    if (typeof baseHash !== "string" || !baseHash) return null;
    if (typeof at !== "number") return null;
    return {
        proposalId,
        mode,
        locate,
        file,
        startLine,
        endLine,
        oldText,
        newText,
        explanation,
        baseHash,
        at,
    };
}

/** 替换文本切成行；空串 = 删除（0 行）；末尾单个换行不额外造空行 */
function replacementLines(newText: string): string[] {
    if (newText === "") return [];
    const norm = normalizeLf(newText);
    const trimmed = norm.endsWith("\n") ? norm.slice(0, -1) : norm;
    return trimmed.split("\n");
}

/**
 * 把提案应用到"当前文件全文"
 *   ⚠️ 只接受哈希未变的文件：提案是快速对象，文件变了直接判失效，不做模糊猜测
 */
export function applyProposal(raw: string, p: ProposalPayload): ApplyResult {
    if (p.mode === "create") {
        return { ok: false, error: "新建文件提案没有旧内容可替换，不能按行级应用" };
    }
    if (hashText(raw) !== p.baseHash) {
        return { ok: false, error: "文件在提案创建后已经变化，提案已失效，请让 AI 重新提交" };
    }
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    if (p.locate === "text") {
        const loc = locateProposalText(raw, p.oldText);
        if (!loc.ok) return { ok: false, error: loc.error };
        const normRaw = normalizeLf(raw);
        const outNorm =
            normRaw.slice(0, loc.index) + normalizeLf(p.newText) + normRaw.slice(loc.index + loc.length);
        return { ok: true, text: eol === "\r\n" ? outNorm.replace(/\n/g, "\r\n") : outNorm };
    }
    const lines = raw.split(eol);
    if (p.startLine < 1 || p.endLine < p.startLine || p.endLine > lines.length) {
        return {
            ok: false,
            error: `行号范围越界: ${p.startLine}-${p.endLine}，当前文件共 ${lines.length} 行`,
        };
    }
    const out = [
        ...lines.slice(0, p.startLine - 1),
        ...replacementLines(p.newText),
        ...lines.slice(p.endLine),
    ];
    return { ok: true, text: out.join(eol) };
}

/** 接受/拒绝决定注入上下文的 custom message 类型 */
export const PROPOSAL_DECISION_CUSTOM_TYPE = "vs-proposal-decision";
/** 宿主 → in-pi 的内部 prompt 前缀（input 事件拦截，不产生用户消息） */
export const PROPOSAL_DECISION_INTERNAL_PREFIX = "pi-bridge-internal:proposal-decision ";

/** 用户对提案的最终决定（进入 LLM 上下文的结构化数据） */
export interface ProposalDecision {
    proposalId: string;
    mode: ProposalMode;
    decision: "accepted" | "rejected";
    file: string;
    startLine: number;
    endLine: number;
    explanation: string;
    /** 自动决策原因（例如提案被顶掉） */
    reason?: string;
    at: number;
}

/** 宿主发给 in-pi 的完整请求：决定 + 是否立刻触发模型请求 */
export interface ProposalDecisionRequest {
    decision: ProposalDecision;
    requestModel: boolean;
}

/** 校验用户决定对象；不合法返回 null */
export function parseProposalDecision(value: unknown): ProposalDecision | null {
    const proposalId = field(value, "proposalId");
    const mode = parseMode(field(value, "mode"));
    if (!mode) return null;
    const decision = field(value, "decision");
    const file = field(value, "file");
    const startLine = field(value, "startLine");
    const endLine = field(value, "endLine");
    const explanation = field(value, "explanation");
    const reason = field(value, "reason");
    const at = field(value, "at");
    if (typeof proposalId !== "string" || !proposalId) return null;
    if (decision !== "accepted" && decision !== "rejected") return null;
    if (typeof file !== "string" || !file) return null;
    if (typeof startLine !== "number" || !Number.isInteger(startLine) || startLine < 1) return null;
    if (typeof endLine !== "number" || !Number.isInteger(endLine) || endLine < startLine) return null;
    if (typeof explanation !== "string") return null;
    if (reason !== undefined && typeof reason !== "string") return null;
    if (typeof at !== "number" || !Number.isFinite(at)) return null;
    return {
        proposalId,
        mode,
        decision,
        file,
        startLine,
        endLine,
        explanation,
        ...(typeof reason === "string" && reason ? { reason } : {}),
        at,
    };
}

/** 解析宿主内部消息（JSON 对象或 JSON 字符串）；不合法返回 null */
export function parseProposalDecisionRequest(value: unknown): ProposalDecisionRequest | null {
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
    const decision = parseProposalDecision(field(obj, "decision"));
    if (!decision) return null;
    return { decision, requestModel };
}

/** 生成给模型看的决策说明（简洁、不塞整段文件内容） */
export function formatProposalDecision(d: ProposalDecision): string {
    const range = d.startLine === d.endLine ? `${d.startLine}` : `${d.startLine}-${d.endLine}`;
    const target = d.mode === "create" ? `${d.file}（新文件）` : `${d.file}:${range}`;
    const action = d.decision === "accepted" ? "已接受" : "已拒绝";
    const result =
        d.decision === "accepted"
            ? d.mode === "create"
                ? "新文件已创建并保存。"
                : "文件已按提案修改并保存。"
            : d.mode === "create"
                ? "新文件已删除。"
                : "文件未修改。";
    return (
        `[提案决策]\nID: ${d.proposalId}\n用户${action}提案（${target}）。${result}` +
        (d.reason ? `\n原因: ${d.reason}` : "")
    );
}

/**
 * 生成单提案的 unified diff（供 edit 工具渲染器直接展示）
 *   只展示被替换片段本身：全部旧行 - 后全部新行 +，不做上下文合并
 */
export function buildProposalPatch(p: ProposalPayload): string | null {
    if (p.mode !== "edit") return null;
    const oldCount = p.endLine - p.startLine + 1;
    const oldLines =
        p.oldText === ""
            ? Array.from({ length: Math.max(1, oldCount) }, () => "")
            : (() => {
                  const norm = normalizeLf(p.oldText);
                  const trimmed = norm.endsWith("\n") ? norm.slice(0, -1) : norm;
                  return trimmed.split("\n");
              })();
    const newLines = replacementLines(p.newText);
    const lines = [
        `--- a/${p.file}`,
        `+++ b/${p.file}`,
        `@@ -${p.startLine},${oldLines.length} +${p.startLine},${newLines.length} @@`,
        ...oldLines.map((l) => `-${l}`),
        ...newLines.map((l) => `+${l}`),
    ];
    return lines.join("\n") + "\n";
}

/** 评论卡片里展示的简易 diff（渲染层自己加 - / + 前缀） */
export function buildDiff(oldText: string, newText: string): {
    removed: string[];
    added: string[];
} {
    const removed = oldText === "" ? [] : normalizeLf(oldText).split("\n");
    const added = newText === "" ? [] : normalizeLf(newText).replace(/\n$/, "").split("\n");
    return { removed, added };
}
