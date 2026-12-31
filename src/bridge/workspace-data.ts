/**
 * workspace-data - 工作区级扩展数据目录（统一放在 <workspace>/.pi/pi-bridge-vs 下）
 *
 * 数据随工作区走，不设全局维护任务。
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** 工作区内的扩展数据目录名 */
export const WORKSPACE_DATA_DIR = "pi-bridge-vs";

export function workspaceDataDir(workspaceRoot: string): string {
    return path.join(path.resolve(workspaceRoot), ".pi", WORKSPACE_DATA_DIR);
}

export function workspaceToursDir(workspaceRoot: string): string {
    return path.join(workspaceDataDir(workspaceRoot), "tours");
}

export function workspaceDraftsDir(workspaceRoot: string): string {
    return path.join(workspaceDataDir(workspaceRoot), "drafts");
}

export function draftRepoDir(workspaceRoot: string): string {
    return path.join(workspaceDraftsDir(workspaceRoot), "repo.git");
}

/**
 * 让主仓库忽略 .pi/pi-bridge-vs（只写本机 .git/info/exclude，不改受版本控制的 .gitignore）。
 * 非 git 工作区 / 已忽略时静默跳过；幂等。
 */
export function ensureWorkspaceDataExcluded(workspaceRoot: string): void {
    const root = path.resolve(workspaceRoot);
    const env = { ...process.env };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    delete env.GIT_INDEX_FILE;
    delete env.GIT_OBJECT_DIRECTORY;
    delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
    const git = (cwd: string, args: string[]): { ok: boolean; stdout: string } => {
        try {
            return { ok: true, stdout: execFileSync("git", args, { cwd, env, encoding: "utf8" }).trimEnd() };
        } catch {
            return { ok: false, stdout: "" };
        }
    };
    const top = git(root, ["rev-parse", "--show-toplevel"]);
    if (!top.ok || !top.stdout) return;
    const repoRoot = top.stdout;
    const rel = path.relative(repoRoot, workspaceDataDir(root)).split(path.sep).join("/");
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return;

    const ignored = git(repoRoot, ["check-ignore", "-q", "--", rel]);
    if (ignored.ok) return;

    const excludeRes = git(root, ["rev-parse", "--git-path", "info/exclude"]);
    if (!excludeRes.ok || !excludeRes.stdout) return;
    const excludeFile = path.isAbsolute(excludeRes.stdout)
        ? excludeRes.stdout
        : path.resolve(root, excludeRes.stdout);
    const line = `${rel}/`;
    let current = "";
    try {
        current = readFileSync(excludeFile, "utf8");
    } catch {
        current = "";
    }
    if (current.split(/\r?\n/).includes(line)) return;
    mkdirSync(path.dirname(excludeFile), { recursive: true });
    const prefix = current.length === 0 || current.endsWith("\n") ? current : `${current}\n`;
    appendFileSync(excludeFile, `${prefix}${line}\n`, "utf8");
}
