/**
 * tour/edit - 增量编辑与删除
 *
 * 只改 note/标题/顺序/删除不需要干净工作区；改几何/新增帧要求干净并绑定 HEAD。
 */
import { gitClean, headCommit, validateStepsAgainstCommit } from "./git.js";
import {
    assertTitleAvailable,
    cleanFailureMessage,
    defaultAgentDir,
    findTour,
    isRecord,
    parseInputStep,
    tourFilePath,
    tourSummary,
    writeTourFile,
} from "./storage.js";
import type { StepInput, Tour, TourEditOp, TourStep, TourSummary } from "./types.js";
import { unlinkSync } from "node:fs";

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

