/**
 * tour-git - 剧本快照的 Git 读写（创建时绑定 commit；播放时从 git 推导当前位置）
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { StepInput } from "./tour-types.js";

const MAX_BUFFER = 32 * 1024 * 1024;

export function gitText(cwd: string, args: string[]): string {
    return execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: MAX_BUFFER,
    });
}

function gitRun(cwd: string, args: string[]): string {
    return gitText(cwd, args).trimEnd();
}

export interface GitInfo {
    repoRoot: string;
    /** 工作区根相对 git 仓库根的路径前缀（无前缀为 ""） */
    prefix: string;
}

export function gitInfo(workspaceRoot: string): GitInfo {
    let repoRoot: string;
    try {
        repoRoot = gitRun(workspaceRoot, ["rev-parse", "--show-toplevel"]);
    } catch {
        throw new Error("当前工作区不是 Git 仓库，剧本需要绑定 Git 提交");
    }
    const rel = path.relative(repoRoot, workspaceRoot).split(path.sep).join("/");
    if (rel.startsWith("..")) throw new Error("工作区不在 Git 仓库目录内");
    return { repoRoot, prefix: rel === "." ? "" : rel };
}

export function normalizeStepFile(file: string): string {
    const raw = file.trim().replace(/\\/g, "/");
    if (!raw) throw new Error("帧的 file 不能为空");
    if (raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)) throw new Error(`帧的 file 必须是工作区相对路径: ${file}`);
    const norm = path.posix.normalize(raw);
    if (norm === ".." || norm.startsWith("../")) throw new Error(`帧的 file 不能超出工作区: ${file}`);
    return norm.replace(/^\.\//, "");
}

function repoPath(info: GitInfo, file: string): string {
    const norm = normalizeStepFile(file);
    return info.prefix ? `${info.prefix}/${norm}` : norm;
}

export interface CleanResult {
    clean: boolean;
    dirty: string[];
}

/** workspace 范围是否干净 */
export function gitClean(workspaceRoot: string): CleanResult {
    let out: string;
    try {
        out = gitText(workspaceRoot, ["status", "--porcelain", "--untracked-files=normal", "--", "."]);
    } catch {
        return { clean: false, dirty: ["无法读取 git status"] };
    }
    const dirty = out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    return { clean: dirty.length === 0, dirty };
}

export function headCommit(workspaceRoot: string): string {
    try {
        return gitRun(workspaceRoot, ["rev-parse", "HEAD"]);
    } catch {
        throw new Error("当前 Git 仓库还没有任何提交，无法绑定 commit");
    }
}

export function commitSubject(workspaceRoot: string, commit: string): string {
    try {
        return gitRun(workspaceRoot, ["log", "-1", "--format=%s", commit]).trim();
    } catch {
        return "";
    }
}

export function commitExists(workspaceRoot: string, commit: string): boolean {
    try {
        gitText(workspaceRoot, ["cat-file", "-e", `${commit}^{commit}`]);
        return true;
    } catch {
        return false;
    }
}

/** 读取某个提交里的文件内容；文件不存在返回 undefined */
export function snapshotFile(workspaceRoot: string, commit: string, file: string): string | undefined {
    try {
        const info = gitInfo(workspaceRoot);
        const target = repoPath(info, file);
        return gitText(info.repoRoot, ["show", `${commit}:${target}`]);
    } catch {
        return undefined;
    }
}

/** 从旧 commit 到当前工作区的统一 diff（含 rename 探测；路径相对工作区） */
export function diffSinceCommit(workspaceRoot: string, commit: string): string {
    return gitText(workspaceRoot, [
        "diff",
        "--relative",
        "--no-color",
        "--no-ext-diff",
        "-U0",
        "-M",
        commit,
        "--",
        ".",
    ]);
}

export function readWorkingFile(workspaceRoot: string, file: string): string | undefined {
    try {
        return readFileSync(path.resolve(workspaceRoot, file), "utf8");
    } catch {
        return undefined;
    }
}

export function contentLines(content: string): string[] {
    if (content === "") return [];
    return content.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
}

/** 按某个 commit 校验帧的文件与行号，返回规范化后的输入帧 */
export function validateStepsAgainstCommit(
    workspaceRoot: string,
    commit: string,
    steps: StepInput[],
): StepInput[] {
    const cache = new Map<string, string | undefined>();
    const normalized: StepInput[] = [];
    for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const label = `第 ${i + 1} 帧`;
        const file = normalizeStepFile(step.file);
        let content = cache.get(file);
        if (content === undefined && !cache.has(file)) {
            content = snapshotFile(workspaceRoot, commit, file);
            cache.set(file, content);
        }
        if (content === undefined) {
            throw new Error(`${label}: 提交 ${commit.slice(0, 7)} 里找不到文件 ${file}`);
        }
        const lines = contentLines(content);
        if (!Number.isInteger(step.line) || step.line < 1 || step.line > lines.length) {
            throw new Error(`${label}: ${file} 行号 ${step.line} 超出提交范围（1-${lines.length}）`);
        }
        let endLine: number | undefined;
        if (step.endLine !== undefined) {
            if (!Number.isInteger(step.endLine) || step.endLine < step.line || step.endLine > lines.length) {
                throw new Error(`${label}: 结束行 ${step.endLine} 超出范围（${step.line}-${lines.length}）`);
            }
            endLine = step.endLine;
        }
        normalized.push({
            file,
            line: step.line,
            ...(endLine !== undefined ? { endLine } : {}),
            note: step.note,
        });
    }
    return normalized;
}
