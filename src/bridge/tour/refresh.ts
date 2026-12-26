/**
 * tour/refresh - 播放/查询时把帧从绑定的 commit 推导到当前真实文件并回写
 */
import { resolveFrame } from "./trace.js";
import { gitClean, headCommit } from "./git.js";
import { defaultAgentDir, findTour, writeTourFile } from "./storage.js";
import type { FrameResolution, Tour, TourStep } from "./types.js";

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

