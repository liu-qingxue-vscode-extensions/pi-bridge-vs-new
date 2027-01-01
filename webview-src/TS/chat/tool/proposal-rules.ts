/**
 * proposal-rules - 单提案工具参数判定（纯规则，供渲染器与测试共用）
 *
 * vs_propose_single 只有两种形态：
 *   · create：文件不存在，args 只有 file/newText/explanation
 *   · edit：文件已存在，args 带 oldText 或 startLine/endLine
 */
export type ProposalToolMode = "create" | "edit";

export interface ProposalSingleArgs {
    file: string;
    newText: string;
    oldText?: unknown;
    startLine?: unknown;
    endLine?: unknown;
    explanation?: unknown;
}

function prop(obj: unknown, key: string): unknown {
    if (!obj || typeof obj !== "object") return undefined;
    return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

/** 从 args 判定单提案是新建文件（write）还是修改现有文件（edit） */
export function proposalModeFromArgs(args: unknown): ProposalToolMode | null {
    if (!args || typeof args !== "object" || Array.isArray(args)) return null;
    const file = prop(args, "file");
    const newText = prop(args, "newText");
    if (typeof file !== "string" || !file.trim() || typeof newText !== "string") return null;
    const hasOld = prop(args, "oldText") !== undefined;
    const hasRange = prop(args, "startLine") !== undefined || prop(args, "endLine") !== undefined;
    return hasOld || hasRange ? "edit" : "create";
}

/** 转成 write 渲染器参数（新建文件提案） */
export function toWriteRendererArgs(args: unknown): { path: string; content: string } | null {
    const file = prop(args, "file");
    const newText = prop(args, "newText");
    if (typeof file !== "string" || !file.trim() || typeof newText !== "string") return null;
    return { path: file, content: newText };
}

/** 转成 edit 渲染器参数（修改文件提案；diff 由 details.patch 提供） */
export function toEditRendererArgs(args: unknown): { path: string } | null {
    const file = prop(args, "file");
    if (typeof file !== "string" || !file.trim()) return null;
    return { path: file };
}
