/**
 * tour/create - 创建剧本：校验输入、要求干净工作区、每帧绑定 HEAD
 */
import { gitClean, headCommit, validateStepsAgainstCommit } from "./git.js";
import { defaultAgentDir, parseInputStep, writeTourFile, assertTitleAvailable, cleanFailureMessage } from "./storage.js";
import type { Tour } from "./types.js";

export interface CreateTourInput {
    title: string;
    steps: unknown[];
}

function newTourId(): string {
    return `tour-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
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
