/**
 * tour - 剧本文档存储与增量编辑（一个剧本 = 一个自包含 JSON；每帧独立绑定 Git commit）
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { gitClean, headCommit, validateStepsAgainstCommit } from "./tour-git.js";
import { resolveFrame } from "./tour-trace.js";
import type {
    FrameResolution,
    StepInput,
    Tour,
    TourEditOp,
    TourOutline,
    TourStep,
    TourSummary,
} from "./tour-types.js";

export const TOUR_DIR = "tours";
export const TOUR_PLAY_ENTRY_CUSTOM_TYPE = "vs-tour-play";

export type { FrameResolution, Tour, TourEditOp, TourOutline, TourStep, TourSummary } from "./tour-types.js";

/** pi 数据目录：与 audit / skills 同级，不放进项目工作区 */
export function defaultAgentDir(): string {
    const env = process.env.PI_CODING_AGENT_DIR;
    if (env && env.trim()) return env.trim();
    return path.join(homedir(), ".pi", "agent");
}

export function projectKey(workspaceRoot: string): string {
    const abs = path.resolve(workspaceRoot);
    const base = path.basename(abs).replace(/[^A-Za-z0-9._-]/g, "_") || "project";
    const hash = createHash("sha1").update(abs).digest("hex").slice(0, 8);
    return `${base}-${hash}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function newTourId(): string {
    return `tour-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function parseInputStep(raw: unknown, label: string): StepInput {
    if (!isRecord(raw)) throw new Error(`${label}: 帧必须是对象`);
    if (typeof raw.file !== "string" || !raw.file.trim()) throw new Error(`${label}: file 不能为空`);
    if (typeof raw.line !== "number" || !Number.isInteger(raw.line) || raw.line < 1) {
        throw new Error(`${label}: line 必须是 >=1 的整数`);
    }
    let endLine: number | undefined;
    if (raw.endLine !== undefined && raw.endLine !== null) {
        if (typeof raw.endLine !== "number" || !Number.isInteger(raw.endLine)) {
            throw new Error(`${label}: endLine 必须是整数`);
        }
        endLine = raw.endLine;
    }
    const note = typeof raw.note === "string" ? raw.note : "";
    return {
        file: raw.file.trim(),
        line: raw.line,
        ...(endLine !== undefined ? { endLine } : {}),
        note,
    };
}

function parseStoredStep(raw: unknown, label: string, fallbackCommit?: string): TourStep {
    const base = parseInputStep(raw, label);
    if (!isRecord(raw)) throw new Error(`${label}: 帧必须是对象`);
    const commitRaw = typeof raw.commit === "string" ? raw.commit : fallbackCommit;
    if (!commitRaw || !commitRaw.trim()) throw new Error(`${label}: 缺少 commit`);
    const step: TourStep = { ...base, commit: commitRaw.trim() };
    if (raw.broken === true) step.broken = true;
    if (typeof raw.brokenReason === "string") step.brokenReason = raw.brokenReason;
    return step;
}

export function tourDir(workspaceRoot: string, agentDir = defaultAgentDir()): string {
    return path.join(agentDir, TOUR_DIR, projectKey(workspaceRoot));
}

export function tourFilePath(workspaceRoot: string, id: string, agentDir = defaultAgentDir()): string {
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw new Error(`非法剧目 id: ${id}`);
    return path.join(tourDir(workspaceRoot, agentDir), `${id}.json`);
}

function parseTour(raw: unknown, file: string): Tour | undefined {
    if (!isRecord(raw) || raw.version !== 1) return undefined;
    if (typeof raw.id !== "string" || typeof raw.title !== "string" || typeof raw.createdAt !== "string") {
        return undefined;
    }
    if (!Array.isArray(raw.steps)) return undefined;
    const fallbackCommit = typeof raw.commit === "string" ? raw.commit : undefined;
    try {
        const steps = raw.steps.map((item, i) => parseStoredStep(item, `${file}[${i + 1}]`, fallbackCommit));
        return {
            version: 1,
            id: raw.id,
            title: raw.title,
            createdAt: raw.createdAt,
            ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
            steps,
        };
    } catch {
        return undefined;
    }
}

function readTourFile(file: string): Tour | undefined {
    try {
        return parseTour(JSON.parse(readFileSync(file, "utf8")), file);
    } catch {
        return undefined;
    }
}

export function listTours(workspaceRoot: string, agentDir = defaultAgentDir()): Tour[] {
    const dir = tourDir(workspaceRoot, agentDir);
    if (!existsSync(dir)) return [];
    const tours: Tour[] = [];
    for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const tour = readTourFile(path.join(dir, name));
        if (tour) tours.push(tour);
    }
    return tours.sort((a, b) => {
        const at = a.updatedAt ?? a.createdAt;
        const bt = b.updatedAt ?? b.createdAt;
        return bt.localeCompare(at);
    });
}

export function findTour(workspaceRoot: string, key: string, agentDir = defaultAgentDir()): Tour | undefined {
    const needle = key.trim();
    if (!needle) return undefined;
    const all = listTours(workspaceRoot, agentDir);
    return all.find((t) => t.id === needle) ?? all.find((t) => t.title === needle);
}

export function tourSummary(tour: Tour): TourSummary {
    return {
        id: tour.id,
        title: tour.title,
        createdAt: tour.createdAt,
        ...(tour.updatedAt ? { updatedAt: tour.updatedAt } : {}),
        stepCount: tour.steps.length,
        brokenCount: tour.steps.filter((s) => s.broken === true).length,
    };
}

function previewNote(note: string): string {
    const flat = note.replace(/\s+/g, " ").trim();
    return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
}

export function tourOutline(tour: Tour): TourOutline {
    return {
        ...tourSummary(tour),
        steps: tour.steps.map((step, i) => ({
            index: i + 1,
            file: step.file,
            line: step.line,
            ...(step.endLine !== undefined ? { endLine: step.endLine } : {}),
            commit: step.commit,
            ...(step.broken === true ? { broken: true } : {}),
            ...(step.brokenReason ? { brokenReason: step.brokenReason } : {}),
            notePreview: previewNote(step.note),
        })),
    };
}

function writeTourFile(workspaceRoot: string, tour: Tour, agentDir = defaultAgentDir()): void {
    mkdirSync(tourDir(workspaceRoot, agentDir), { recursive: true });
    const file = tourFilePath(workspaceRoot, tour.id, agentDir);
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(tour, null, 2) + "\n", "utf8");
    renameSync(tmp, file);
}

function assertTitleAvailable(workspaceRoot: string, title: string, excludeId?: string, agentDir = defaultAgentDir()): void {
    const hit = listTours(workspaceRoot, agentDir).find((t) => t.title === title && t.id !== excludeId);
    if (hit) throw new Error(`已存在同名剧本「${title}」(${hit.id})，请用 vs_tour_edit 修改或换个标题`);
}

function cleanFailureMessage(dirty: string[]): string {
    const lines = dirty.slice(0, 8).join("\n");
    const more = dirty.length > 8 ? `\n…还有 ${dirty.length - 8} 项` : "";
    return `操作需要干净的工作区（请先提交/清理）：\n${lines}${more}`;
}

export interface CreateTourInput {
    title: string;
    steps: unknown[];
}

export function createTour(workspaceRoot: string, raw: CreateTourInput, agentDir = defaultAgentDir()): Tour {
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) throw new Error("剧本标题不能为空");
    if (!Array.isArray(raw.steps) || raw.steps.length === 0) throw new Error("剧本至少需要一帧");
    const inputs = raw.steps.map((item, i) => parseInputStep(item, `steps[${i + 1}]`));
    assertTitleAvailable(workspaceRoot, title, undefined, agentDir);

    const status = gitClean(workspaceRoot);
    if (!status.clean) throw new Error(cleanFailureMessage(status.dirty));
    const commit = headCommit(workspaceRoot);
    const normalized = validateStepsAgainstCommit(workspaceRoot, commit, inputs);

    const now = new Date().toISOString();
    const tour: Tour = {
        version: 1,
        id: newTourId(),
        title,
        createdAt: now,
        steps: normalized.map((s) => ({ ...s, commit })),
    };
    writeTourFile(workspaceRoot, tour, agentDir);
    return tour;
}

function parseEditOp(raw: unknown, index: number): TourEditOp {
    if (!isRecord(raw) || typeof raw.op !== "string") throw new Error(`edits[${index}] 缺少 op`);
    const label = `edits[${index}]`;
    switch (raw.op) {
        case "set_title":
            if (typeof raw.title !== "string" || !raw.title.trim()) throw new Error(`${label}: title 不能为空`);
            return { op: "set_title", title: raw.title.trim() };
        case "patch_step": {
            if (typeof raw.index !== "number") throw new Error(`${label}: index 必须是序号`);
            const patch: Extract<TourEditOp, { op: "patch_step" }> = { op: "patch_step", index: raw.index };
            if (raw.note !== undefined) {
                if (typeof raw.note !== "string") throw new Error(`${label}: note 必须是字符串`);
                patch.note = raw.note;
            }
            if (raw.file !== undefined) {
                if (typeof raw.file !== "string" || !raw.file.trim()) throw new Error(`${label}: file 必须是非空字符串`);
                patch.file = raw.file.trim();
            }
            if (raw.line !== undefined) {
                if (typeof raw.line !== "number" || !Number.isInteger(raw.line)) {
                    throw new Error(`${label}: line 必须是整数`);
                }
                patch.line = raw.line;
            }
            if (raw.endLine !== undefined) {
                if (raw.endLine !== null && typeof raw.endLine !== "number") {
                    throw new Error(`${label}: endLine 必须是数字或 null`);
                }
                patch.endLine = raw.endLine === null ? null : raw.endLine;
            }
            if (patch.note === undefined && patch.file === undefined && patch.line === undefined && patch.endLine === undefined) {
                throw new Error(`${label}: patch_step 没有可修改字段`);
            }
            return patch;
        }
        case "replace_step": {
            if (typeof raw.index !== "number") throw new Error(`${label}: index 必须是序号`);
            return { op: "replace_step", index: raw.index, step: parseInputStep(raw.step, `${label}.step`) };
        }
        case "insert": {
            if (typeof raw.after !== "number") throw new Error(`${label}: after 必须是序号（0 表示插到最前）`);
            return { op: "insert", after: raw.after, step: parseInputStep(raw.step, `${label}.step`) };
        }
        case "append": {
            if (!Array.isArray(raw.steps)) throw new Error(`${label}: steps 必须是数组`);
            return { op: "append", steps: raw.steps.map((item, i) => parseInputStep(item, `${label}.steps[${i + 1}]`)) };
        }
        case "delete":
            if (typeof raw.index !== "number") throw new Error(`${label}: index 必须是序号`);
            return { op: "delete", index: raw.index };
        case "move":
            if (typeof raw.from !== "number" || typeof raw.to !== "number") {
                throw new Error(`${label}: move 需要 from 和 to`);
            }
            return { op: "move", from: raw.from, to: raw.to };
        default:
            throw new Error(`${label}: 未知操作 ${raw.op}`);
    }
}

function checkIndex(value: number, min: number, max: number, label: string): number {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${label} 超出范围（${min}-${max}）: ${value}`);
    }
    return value;
}

function draftStep(input: StepInput): TourStep {
    return { ...input, commit: "" };
}

function applyEditOps(
    io: { title: string; steps: TourStep[] },
    ops: TourEditOp[],
    affected: Set<TourStep>,
): void {
    for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        const label = `edits[${i}]`;
        if (op.op === "set_title") {
            io.title = op.title;
            continue;
        }
        if (op.op === "append") {
            if (op.steps.length === 0) throw new Error(`${label}: append 需要至少一帧`);
            for (const input of op.steps) {
                const step = draftStep(input);
                affected.add(step);
                io.steps.push(step);
            }
            continue;
        }
        if (op.op === "insert") {
            const at = checkIndex(op.after, 0, io.steps.length, `${label}.after`);
            const step = draftStep(op.step);
            affected.add(step);
            io.steps.splice(at, 0, step);
            continue;
        }
        if (op.op === "move") {
            const from = checkIndex(op.from, 1, io.steps.length, `${label}.from`);
            const to = checkIndex(op.to, 1, io.steps.length, `${label}.to`);
            const [item] = io.steps.splice(from - 1, 1);
            io.steps.splice(to - 1, 0, item);
            continue;
        }
        const idx = checkIndex(op.index, 1, io.steps.length, `${label}.index`);
        if (op.op === "delete") {
            io.steps.splice(idx - 1, 1);
            continue;
        }
        if (op.op === "replace_step") {
            const step = draftStep(op.step);
            affected.add(step);
            io.steps[idx - 1] = step;
            continue;
        }
        const prev = io.steps[idx - 1];
        const cur: TourStep = { ...prev };
        if (op.note !== undefined) cur.note = op.note;
        const geometryChanged =
            op.file !== undefined || op.line !== undefined || op.endLine !== undefined;
        if (op.file !== undefined) cur.file = op.file;
        if (op.line !== undefined) cur.line = op.line;
        if (op.endLine === null) delete cur.endLine;
        else if (op.endLine !== undefined) cur.endLine = op.endLine;
        io.steps[idx - 1] = cur;
        if (geometryChanged) {
            affected.add(cur);
        }
    }
}

export interface EditTourInput {
    tour: string;
    edits: unknown[];
}

export function editTour(workspaceRoot: string, raw: EditTourInput, agentDir = defaultAgentDir()): Tour {
    const key = typeof raw.tour === "string" ? raw.tour.trim() : "";
    if (!key) throw new Error("缺少 tour（剧本 id 或标题）");
    const existing = findTour(workspaceRoot, key, agentDir);
    if (!existing) throw new Error(`找不到剧本「${key}」`);
    if (!Array.isArray(raw.edits) || raw.edits.length === 0) throw new Error("edits 不能为空");

    const io = { title: existing.title, steps: existing.steps.map((s) => ({ ...s })) };
    const ops = raw.edits.map((item, i) => parseEditOp(item, i));
    const affected = new Set<TourStep>();
    applyEditOps(io, ops, affected);
    if (!io.title.trim()) throw new Error("剧本标题不能为空");
    if (io.steps.length === 0) throw new Error("剧本至少需要保留一帧");
    assertTitleAvailable(workspaceRoot, io.title, existing.id, agentDir);

    if (affected.size > 0) {
        const status = gitClean(workspaceRoot);
        if (!status.clean) throw new Error(cleanFailureMessage(status.dirty));
        const commit = headCommit(workspaceRoot);
        for (let i = 0; i < io.steps.length; i++) {
            const step = io.steps[i];
            if (!affected.has(step)) continue;
            const [normalized] = validateStepsAgainstCommit(workspaceRoot, commit, [step]);
            io.steps[i] = { ...normalized, commit };
        }
    }

    const next: Tour = {
        ...existing,
        title: io.title,
        steps: io.steps,
        updatedAt: new Date().toISOString(),
    };
    writeTourFile(workspaceRoot, next, agentDir);
    return next;
}

export function deleteTour(workspaceRoot: string, key: string, agentDir = defaultAgentDir()): TourSummary {
    const tour = findTour(workspaceRoot, key.trim(), agentDir);
    if (!tour) throw new Error(`找不到剧本「${key}」`);
    unlinkSync(tourFilePath(workspaceRoot, tour.id, agentDir));
    return tourSummary(tour);
}

function applyResolution(step: TourStep, res: FrameResolution): TourStep {
    const next: TourStep = { ...step };
    if (res.file) next.file = res.file;
    if (res.line !== undefined) next.line = res.line;
    if (res.endLine !== undefined && res.line !== undefined && res.endLine > res.line) {
        next.endLine = res.endLine;
    } else {
        delete next.endLine;
    }
    return next;
}

export interface RefreshResult {
    tour: Tour;
    frame: TourStep;
    resolution: FrameResolution;
    persisted: boolean;
}

/**
 * 校验/推导一帧并回写：
 *   · 找到位置且工作区干净 → 更新 file/line/endLine + commit=HEAD，清除失效标记
 *   · 找不到 → 标记 broken + brokenReason
 *   · 工作区脏且找到 → 返回推导结果但不落盘（避免把脏行号绑到 HEAD）
 */
export function refreshFrame(
    workspaceRoot: string,
    tourKey: string,
    indexOneBased: number,
    agentDir = defaultAgentDir(),
): RefreshResult {
    const tour = findTour(workspaceRoot, tourKey, agentDir);
    if (!tour) throw new Error(`找不到剧本「${tourKey}」`);
    if (!Number.isInteger(indexOneBased) || indexOneBased < 1 || indexOneBased > tour.steps.length) {
        throw new Error(`帧序号超出范围（1-${tour.steps.length}）: ${indexOneBased}`);
    }
    const idx = indexOneBased - 1;
    const step = tour.steps[idx];
    const resolution = resolveFrame(workspaceRoot, step);

    if (resolution.ok && resolution.file && resolution.line) {
        const status = gitClean(workspaceRoot);
        if (!status.clean) {
            return { tour, frame: applyResolution(step, resolution), resolution, persisted: false };
        }
        const commit = headCommit(workspaceRoot);
        const nextStep: TourStep = { ...applyResolution(step, resolution), commit };
        delete nextStep.broken;
        delete nextStep.brokenReason;
        const next: Tour = {
            ...tour,
            steps: tour.steps.map((s, i) => (i === idx ? nextStep : s)),
            updatedAt: new Date().toISOString(),
        };
        const changed =
            step.file !== nextStep.file ||
            step.line !== nextStep.line ||
            step.endLine !== nextStep.endLine ||
            step.commit !== nextStep.commit ||
            step.broken !== undefined ||
            step.brokenReason !== undefined;
        if (changed) {
            writeTourFile(workspaceRoot, next, agentDir);
            return { tour: next, frame: nextStep, resolution, persisted: true };
        }
        return { tour, frame: nextStep, resolution, persisted: false };
    }

    const reason = resolution.reason ?? "无法定位到当前文件";
    const nextStep: TourStep = { ...step, broken: true, brokenReason: reason };
    const next: Tour = {
        ...tour,
        steps: tour.steps.map((s, i) => (i === idx ? nextStep : s)),
        updatedAt: new Date().toISOString(),
    };
    const changed = step.broken !== true || step.brokenReason !== reason;
    if (changed) {
        writeTourFile(workspaceRoot, next, agentDir);
        return { tour: next, frame: nextStep, resolution: { ...resolution, ok: false, reason }, persisted: true };
    }
    return { tour, frame: nextStep, resolution: { ...resolution, ok: false, reason }, persisted: false };
}

export function parseTourPlayEntry(data: unknown): { tourId: string; step?: number } | undefined {
    if (!isRecord(data) || typeof data.tourId !== "string" || !data.tourId.trim()) return undefined;
    if (data.step !== undefined) {
        if (typeof data.step !== "number" || !Number.isInteger(data.step) || data.step < 1) return undefined;
        return { tourId: data.tourId.trim(), step: data.step };
    }
    return { tourId: data.tourId.trim() };
}
