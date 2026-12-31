/**
 * tour/storage - 剧本文档的落盘、解析与查询
 *
 * 一个剧本 = 一个自包含 JSON；统一放在 <pi 数据目录>/pi-bridge-vs/tours 下，不污染工作区。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import type { StepInput, Tour, TourOutline, TourStep, TourSummary } from "./types.js";

/** 扩展专属数据目录（位于 pi agent 目录下） */
export const BRIDGE_DATA_DIR = "pi-bridge-vs";
export const TOUR_DIR = "tours";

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

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseInputStep(raw: unknown, label: string): StepInput {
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

/** 剧本根目录：<agentDir>/pi-bridge-vs/tours */
export function tourRootDir(agentDir = defaultAgentDir()): string {
    return path.join(agentDir, BRIDGE_DATA_DIR, TOUR_DIR);
}

export function tourDir(workspaceRoot: string, agentDir = defaultAgentDir()): string {
    return path.join(tourRootDir(agentDir), projectKey(workspaceRoot));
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

export function writeTourFile(workspaceRoot: string, tour: Tour, agentDir = defaultAgentDir()): void {
    mkdirSync(tourDir(workspaceRoot, agentDir), { recursive: true });
    const file = tourFilePath(workspaceRoot, tour.id, agentDir);
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(tour, null, 2) + "\n", "utf8");
    renameSync(tmp, file);
}

export function assertTitleAvailable(
    workspaceRoot: string,
    title: string,
    excludeId?: string,
    agentDir = defaultAgentDir(),
): void {
    const hit = listTours(workspaceRoot, agentDir).find((t) => t.title === title && t.id !== excludeId);
    if (hit) throw new Error(`已存在同名剧本「${title}」(${hit.id})，请用 vs_tour_edit 修改或换个标题`);
}

export function cleanFailureMessage(dirty: string[]): string {
    const lines = dirty.slice(0, 8).join("\n");
    const more = dirty.length > 8 ? `\n…还有 ${dirty.length - 8} 项` : "";
    return `操作需要干净的工作区（请先提交/清理）：\n${lines}${more}`;
}
