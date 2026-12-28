/**
 * tour-create-parse - vs_tour_create 结果/卡片数据纯解析
 */
export interface TourEmbedStep {
    index: number;
    file: string;
    line: number;
    endLine?: number;
    notePreview: string;
    broken?: boolean;
    brokenReason?: string;
}

export interface TourEmbedData {
    id: string;
    title: string;
    createdAt?: string;
    updatedAt?: string;
    stepCount: number;
    brokenCount: number;
    steps: TourEmbedStep[];
}

function str(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function previewNote(note: string): string {
    const flat = note.replace(/\s+/g, " ").trim();
    return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
}

/** 工具返回两段文本：第一行元信息（卡片已表达，不展示）；剩余提示（灰体斜体小字） */
export function splitTourCreateResult(raw: string): { metadata: string; hint: string } {
    const normalized = raw.replace(/\r\n?/g, "\n").trim();
    if (!normalized) return { metadata: "", hint: "" };
    const nl = normalized.indexOf("\n");
    if (nl >= 0) {
        return {
            metadata: normalized.slice(0, nl).trim(),
            hint: normalized.slice(nl + 1).trim(),
        };
    }
    const hintAt = normalized.indexOf("需要给用户看时");
    if (hintAt > 0) {
        return {
            metadata: normalized.slice(0, hintAt).trim(),
            hint: normalized.slice(hintAt).trim(),
        };
    }
    return { metadata: normalized, hint: "" };
}

function parseSteps(raw: unknown): TourEmbedStep[] {
    if (!Array.isArray(raw)) return [];
    const out: TourEmbedStep[] = [];
    raw.forEach((item, i) => {
        if (!item || typeof item !== "object") return;
        const s = item as Record<string, unknown>;
        const file = str(s.file);
        const line = typeof s.line === "number" ? s.line : 0;
        if (!file || !line) return;
        const endLine = typeof s.endLine === "number" ? s.endLine : undefined;
        const note = typeof s.notePreview === "string" ? s.notePreview : previewNote(str(s.note));
        const step: TourEmbedStep = {
            index: typeof s.index === "number" ? s.index : i + 1,
            file,
            line,
            ...(endLine !== undefined ? { endLine } : {}),
            notePreview: note,
        };
        if (s.broken === true) step.broken = true;
        if (typeof s.brokenReason === "string") step.brokenReason = s.brokenReason;
        out.push(step);
    });
    return out;
}

/** details 优先（含 outline steps）；旧历史只有 summary 时用 args.steps 兜底 */
export function parseTourCreateData(args: unknown, details: unknown): TourEmbedData | null {
    const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
    const d = details && typeof details === "object" ? (details as Record<string, unknown>) : {};
    const title = str(d.title) || str(a.title);
    if (!title) return null;
    const detailSteps = parseSteps(d.steps);
    const steps = detailSteps.length ? detailSteps : parseSteps(a.steps);
    const createdAt = str(d.createdAt);
    const updatedAt = str(d.updatedAt);
    const stepCount = typeof d.stepCount === "number" ? d.stepCount : steps.length;
    const brokenCount =
        typeof d.brokenCount === "number" ? d.brokenCount : steps.filter((s) => s.broken).length;
    const id = str(d.id) || str(a.id);
    return {
        id,
        title,
        ...(createdAt ? { createdAt } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        stepCount,
        brokenCount,
        steps,
    };
}

export interface TourActionCardState {
    disable: boolean;
    status: string;
    tone: "muted" | "error";
}

/** 播放/删除动作回执 → 卡片按钮懒置灰 + 状态文案 */
export function tourActionCardState(r: {
    action: "play" | "delete";
    ok: boolean;
    missing?: boolean;
    cancelled?: boolean;
    error?: string;
}): TourActionCardState | null {
    if (r.cancelled) return null;
    if (!r.ok && r.missing) return { disable: true, status: "未找到剧本", tone: "error" };
    if (r.action === "delete" && r.ok) return { disable: true, status: "已删除", tone: "muted" };
    if (!r.ok && r.error) return { disable: false, status: r.error, tone: "error" };
    return null;
}

/** vs_tour_delete 顶部名字：优先参数 tour；旧/缺失时从结果文本「已删除剧本「...」」兜底 */
export function tourDeleteName(args: unknown, rawText = ""): string {
    if (args && typeof args === "object") {
        const tour = (args as { tour?: unknown }).tour;
        if (typeof tour === "string" && tour.trim()) return tour.trim();
    }
    const m = /已删除剧本「(.*?)」/.exec(rawText);
    return m ? m[1] : "";
}

/** vs_tour_list 是否空列表（无剧本提示） */
export function isTourListEmpty(rawText: string): boolean {
    return rawText.trim() === "还没有任何剧本。";
}
