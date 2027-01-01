/**
 * draft/repo - 工作区草稿仓库（独立 git 仓库，记录工具调用后的工作区快照）
 *
 * 约定：
 *   · 仓库目录：<workspace>/.pi/pi-bridge-vs/drafts/repo.git
 *   · 元数据：<workspace>/.pi/pi-bridge-vs/meta.json
 *   · 草稿仓库使用独立 GIT_DIR + --work-tree=<workspace>，不复制主仓库历史；
 *   · 尊重工作区 .gitignore，并强制排除 .pi/pi-bridge-vs 自身；
 *   · 每次工具调用后 capture：工作区相对草稿 HEAD 有变化才提交。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
    draftRepoDir,
    ensureWorkspaceDataExcluded,
    workspaceDataDir,
    workspaceDraftsDir,
} from "../workspace-data.js";

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 32 * 1024 * 1024;

const GIT_IDENTITY = [
    "-c",
    "user.name=pi-bridge-vs",
    "-c",
    "user.email=pi-bridge-vs@localhost",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=/dev/null",
];

export interface DraftMeta {
    version: 1;
    workspaceRoot: string;
    createdAt: string;
    /** 创建草稿仓库时主仓库 HEAD（无主仓库/无提交时为 null） */
    mainHead: string | null;
}

export interface CreateDraftResult {
    created: boolean;
    meta: DraftMeta;
}

export interface DraftCaptureContext {
    toolName?: string;
    toolCallId?: string;
    /** 嵌套调用的父工具调用 id（如包装器调用 id） */
    parentToolCallId?: string | null;
    /** 所属 pi 会话 id（用于从草稿提交回溯会话工具调用） */
    sessionId?: string | null;
    isError?: boolean;
    /** 包装工具传入的提案描述；没有则为 null */
    proposalDescription?: string | null;
}

export interface DraftCaptureResult {
    ok: boolean;
    changed: boolean;
    commit?: string;
    reason?: "absent" | "unchanged" | "error";
    error?: string;
}

interface GitResult {
    stdout: string;
    stderr: string;
    code: number;
}

function prop(obj: unknown, key: string): unknown {
    if (typeof obj !== "object" || obj === null) return undefined;
    return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

function cleanGitEnv(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    delete env.GIT_INDEX_FILE;
    delete env.GIT_OBJECT_DIRECTORY;
    delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
    env.GIT_TERMINAL_PROMPT = "0";
    return env;
}

async function gitRun(cwd: string, args: string[]): Promise<GitResult> {
    try {
        const { stdout, stderr } = await execFileAsync("git", args, {
            cwd,
            env: cleanGitEnv(),
            encoding: "utf8",
            maxBuffer: MAX_BUFFER,
        });
        return { stdout, stderr, code: 0 };
    } catch (err) {
        const code = prop(err, "code");
        if (typeof code === "number") {
            const stdout = prop(err, "stdout");
            const stderr = prop(err, "stderr");
            return {
                stdout: typeof stdout === "string" ? stdout : "",
                stderr: typeof stderr === "string" ? stderr : "",
                code,
            };
        }
        const rawMessage = prop(err, "message");
        const message = typeof rawMessage === "string" ? rawMessage : String(err);
        throw new Error(`git 执行失败: ${message}`);
    }
}

async function gitShadow(
    gitDir: string,
    workTree: string,
    args: string[],
    withIdentity = false,
): Promise<GitResult> {
    const prefix = withIdentity ? GIT_IDENTITY : [];
    return gitRun(workTree, [...prefix, "--git-dir", gitDir, "--work-tree", workTree, ...args]);
}

function assertOk(res: GitResult, what: string): string {
    if (res.code !== 0) {
        const detail = (res.stderr || res.stdout || "").trim();
        throw new Error(`${what}失败${detail ? `: ${detail}` : ""}`);
    }
    return res.stdout.trim();
}

export function draftMetaPath(workspaceRoot: string): string {
    return path.join(workspaceDataDir(workspaceRoot), "meta.json");
}

function parseMeta(raw: unknown): DraftMeta | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const version = prop(raw, "version");
    if (version !== 1) return null;
    const workspaceRoot = prop(raw, "workspaceRoot");
    if (typeof workspaceRoot !== "string" || !workspaceRoot.trim()) return null;
    const createdAt = prop(raw, "createdAt");
    if (typeof createdAt !== "string" || !createdAt.trim()) return null;
    const mainHead = prop(raw, "mainHead");
    if (mainHead !== null && typeof mainHead !== "string") return null;
    return {
        version: 1,
        workspaceRoot,
        createdAt,
        mainHead: mainHead ?? null,
    };
}

/** 读取草稿仓库元数据；不存在/损坏返回 null */
export function readDraftMeta(workspaceRoot: string): DraftMeta | null {
    const file = draftMetaPath(workspaceRoot);
    if (!existsSync(file)) return null;
    try {
        return parseMeta(JSON.parse(readFileSync(file, "utf8")));
    } catch {
        return null;
    }
}

/** 草稿仓库是否已初始化（以 repo.git/HEAD 存在为准） */
export function draftRepoExists(workspaceRoot: string): boolean {
    return existsSync(path.join(draftRepoDir(workspaceRoot), "HEAD"));
}

/** 读取草稿仓库当前 HEAD；不存在/失败返回 null */
export async function readDraftHead(workspaceRoot: string): Promise<string | null> {
    const root = path.resolve(workspaceRoot);
    if (!draftRepoExists(root)) return null;
    const res = await gitShadow(draftRepoDir(root), root, ["rev-parse", "HEAD"]);
    const hash = res.code === 0 ? res.stdout.trim() : "";
    return hash || null;
}

/** 路径是否位于 Git 工作树内；非仓库路径不参与草稿仓库 */
export async function isGitRepository(workspaceRoot: string): Promise<boolean> {
    const root = path.resolve(workspaceRoot);
    if (!existsSync(root)) return false;
    const res = await gitRun(root, ["rev-parse", "--is-inside-work-tree"]);
    return res.code === 0 && res.stdout.trim() === "true";
}

async function readMainHead(workspaceRoot: string): Promise<string | null> {
    const res = await gitRun(workspaceRoot, ["rev-parse", "--verify", "HEAD"]);
    if (res.code !== 0) return null;
    const head = res.stdout.trim();
    return head || null;
}

function shadowExcludeContent(): string {
    return [
        "# pi-bridge-vs draft repo: 强制排除自身与主仓库内部目录",
        "/.pi/pi-bridge-vs/",
        "/.git/",
        "",
    ].join("\n");
}

function uniqueTempDir(draftsDir: string): string {
    return path.join(
        draftsDir,
        `.repo.git.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    );
}

function writeMetaAtomic(workspaceRoot: string, meta: DraftMeta): void {
    const file = draftMetaPath(workspaceRoot);
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    writeFileSync(tmp, JSON.stringify(meta, null, 2) + "\n", "utf8");
    renameSync(tmp, file);
}

/**
 * 初始化草稿仓库：复制当前工作区状态为初始提交（不含主仓库历史，不含 ignore/自身数据）。
 * 已存在则直接返回已有元数据，不重复创建。
 */
export async function createDraftRepo(workspaceRoot: string): Promise<CreateDraftResult> {
    const root = path.resolve(workspaceRoot);
    if (!(await isGitRepository(root))) {
        throw new Error("当前路径不是 Git 仓库，无法创建草稿仓库");
    }
    if (draftRepoExists(root)) {
        const existing = readDraftMeta(root);
        if (existing) return { created: false, meta: existing };
        const meta: DraftMeta = {
            version: 1,
            workspaceRoot: root,
            createdAt: new Date().toISOString(),
            mainHead: await readMainHead(root),
        };
        writeMetaAtomic(root, meta);
        return { created: false, meta };
    }

    const draftsDir = workspaceDraftsDir(root);
    mkdirSync(draftsDir, { recursive: true });
    const mainHead = await readMainHead(root);
    const tmpDir = uniqueTempDir(draftsDir);
    let moved = false;
    try {
        ensureWorkspaceDataExcluded(root);

        const init = await gitRun(root, ["init", "--bare", "--initial-branch=main", tmpDir]);
        assertOk(init, "初始化草稿仓库");

        mkdirSync(path.join(tmpDir, "info"), { recursive: true });
        writeFileSync(path.join(tmpDir, "info", "exclude"), shadowExcludeContent(), "utf8");

        const add = await gitShadow(tmpDir, root, ["add", "-A"]);
        assertOk(add, "添加工作区初始快照");
        const commit = await gitShadow(
            tmpDir,
            root,
            ["commit", "--allow-empty", "--no-verify", "-m", "draft: init"],
            true,
        );
        assertOk(commit, "创建草稿初始提交");

        const repoDir = draftRepoDir(root);
        if (existsSync(repoDir)) {
            // 并发创建：另一个流程已落好仓库 → 放弃本次临时目录
            rmSync(tmpDir, { recursive: true, force: true });
            const existing = readDraftMeta(root);
            if (existing) return { created: false, meta: existing };
        }
        renameSync(tmpDir, repoDir);
        moved = true;

        const meta: DraftMeta = {
            version: 1,
            workspaceRoot: root,
            createdAt: new Date().toISOString(),
            mainHead,
        };
        try {
            writeMetaAtomic(root, meta);
        } catch (err) {
            rmSync(repoDir, { recursive: true, force: true });
            moved = false;
            throw err;
        }
        return { created: true, meta };
    } catch (err) {
        if (!moved) rmSync(tmpDir, { recursive: true, force: true });
        throw err;
    }
}

function buildCommitMessage(ctx: DraftCaptureContext): string {
    const tool = typeof ctx.toolName === "string" && ctx.toolName.trim() ? ctx.toolName.trim() : "unknown";
    const lines = [`draft: ${tool}`, "", `Pi-Tool: ${tool}`];
    if (typeof ctx.toolCallId === "string" && ctx.toolCallId.trim()) {
        lines.push(`Pi-Tool-Call: ${ctx.toolCallId.trim()}`);
    }
    if (typeof ctx.parentToolCallId === "string" && ctx.parentToolCallId.trim()) {
        lines.push(`Pi-Parent-Tool-Call: ${ctx.parentToolCallId.trim()}`);
    }
    if (typeof ctx.sessionId === "string" && ctx.sessionId.trim()) {
        lines.push(`Pi-Session: ${ctx.sessionId.trim()}`);
    }
    if (ctx.isError === true) lines.push("Pi-Tool-Error: true");
    const description =
        typeof ctx.proposalDescription === "string" && ctx.proposalDescription.trim()
            ? ctx.proposalDescription.trim()
            : null;
    lines.push(`Pi-Proposal-Description: ${JSON.stringify(description)}`);
    return lines.join("\n");
}

/**
 * 每次工具调用结束调用：工作区相对草稿 HEAD 有变化就提交一次。
 * 草稿仓库不存在时返回 ok:false, reason:"absent"（不创建、不报错）。
 */
const captureQueues = new Map<string, Promise<unknown>>();

export function captureDraftSnapshot(
    workspaceRoot: string,
    ctx: DraftCaptureContext = {},
): Promise<DraftCaptureResult> {
    const key = path.resolve(workspaceRoot);
    const prev = captureQueues.get(key) ?? Promise.resolve();
    const chained = prev.then(() => captureOnce(key, ctx));
    const guard = chained.catch(() => undefined);
    captureQueues.set(key, guard);
    void guard.finally(() => {
        if (captureQueues.get(key) === guard) captureQueues.delete(key);
    });
    return chained;
}

async function captureOnce(root: string, ctx: DraftCaptureContext): Promise<DraftCaptureResult> {
    if (!draftRepoExists(root)) {
        return { ok: false, changed: false, reason: "absent" };
    }
    const repoDir = draftRepoDir(root);
    try {
        const add = await gitShadow(repoDir, root, ["add", "-A"]);
        if (add.code !== 0) {
            return {
                ok: false,
                changed: false,
                reason: "error",
                error: (add.stderr || add.stdout || "git add 失败").trim(),
            };
        }
        const diff = await gitShadow(repoDir, root, ["diff", "--cached", "--quiet", "HEAD", "--"]);
        if (diff.code === 0) return { ok: true, changed: false, reason: "unchanged" };
        if (diff.code !== 1) {
            return {
                ok: false,
                changed: false,
                reason: "error",
                error: (diff.stderr || diff.stdout || "git diff 失败").trim(),
            };
        }
        const commit = await gitShadow(
            repoDir,
            root,
            ["commit", "--no-verify", "-m", buildCommitMessage(ctx)],
            true,
        );
        if (commit.code !== 0) {
            return {
                ok: false,
                changed: false,
                reason: "error",
                error: (commit.stderr || commit.stdout || "git commit 失败").trim(),
            };
        }
        const head = await gitShadow(repoDir, root, ["rev-parse", "HEAD"]);
        const hash = head.code === 0 ? head.stdout.trim() : undefined;
        return { ok: true, changed: true, commit: hash };
    } catch (err) {
        return {
            ok: false,
            changed: false,
            reason: "error",
            error: err instanceof Error ? err.message : String(err),
        };
    }
}

export interface DraftCommitMeta {
    hash: string;
    toolName: string;
    toolCallId: string | null;
    parentToolCallId: string | null;
    sessionId: string | null;
    isError: boolean;
    proposalDescription: string | null;
}

function parseDraftCommitMessage(message: string): Omit<DraftCommitMeta, "hash"> {
    let toolName = "unknown";
    let toolCallId: string | null = null;
    let parentToolCallId: string | null = null;
    let sessionId: string | null = null;
    let isError = false;
    let proposalDescription: string | null = null;
    for (const line of message.split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx < 0) continue;
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim();
        if (key === "Pi-Tool") toolName = value || "unknown";
        else if (key === "Pi-Tool-Call") toolCallId = value || null;
        else if (key === "Pi-Parent-Tool-Call") parentToolCallId = value || null;
        else if (key === "Pi-Session") sessionId = value || null;
        else if (key === "Pi-Tool-Error" && value === "true") isError = true;
        else if (key === "Pi-Proposal-Description") {
            if (value === "null") proposalDescription = null;
            else {
                try {
                    const parsed = JSON.parse(value);
                    proposalDescription = typeof parsed === "string" ? parsed : null;
                } catch {
                    proposalDescription = value || null;
                }
            }
        }
    }
    return { toolName, toolCallId, parentToolCallId, sessionId, isError, proposalDescription };
}

/** 列出 start..end 之间（不含 start、含 end）的一串第一父提交，按时间正序 */
export async function listDraftCommits(
    workspaceRoot: string,
    startCommit: string,
    endCommit: string,
): Promise<DraftCommitMeta[]> {
    const root = path.resolve(workspaceRoot);
    if (!draftRepoExists(root)) return [];
    const repo = draftRepoDir(root);
    const revs = await gitShadow(repo, root, [
        "rev-list",
        "--reverse",
        "--first-parent",
        `${startCommit}..${endCommit}`,
    ]);
    if (revs.code !== 0) {
        throw new Error(`读取草稿提交链失败: ${(revs.stderr || revs.stdout || "").trim()}`);
    }
    const out: DraftCommitMeta[] = [];
    for (const hash of revs.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
        const msg = await gitShadow(repo, root, ["show", "-s", "--format=%B", hash]);
        if (msg.code !== 0) continue;
        out.push({ hash, ...parseDraftCommitMessage(msg.stdout) });
    }
    return out;
}

/** 两个草稿提交之间的完整 patch（二进制安全，按最终工作区相对路径） */
export async function draftCommitPatch(
    workspaceRoot: string,
    fromCommit: string,
    toCommit: string,
): Promise<string> {
    const root = path.resolve(workspaceRoot);
    const repo = draftRepoDir(root);
    const res = await gitShadow(repo, root, [
        "diff",
        "--binary",
        "--full-index",
        "--find-renames",
        "--no-color",
        fromCommit,
        toCommit,
        "--",
    ]);
    if (res.code !== 0) {
        throw new Error(`生成帧 patch 失败: ${(res.stderr || res.stdout || "").trim()}`);
    }
    return res.stdout;
}

/** 两个草稿提交之间变化的工作区相对路径 */
export async function draftChangedFiles(
    workspaceRoot: string,
    fromCommit: string,
    toCommit: string,
): Promise<string[]> {
    const root = path.resolve(workspaceRoot);
    const repo = draftRepoDir(root);
    const res = await gitShadow(repo, root, ["diff", "--name-only", "-z", fromCommit, toCommit, "--"]);
    if (res.code !== 0) return [];
    return res.stdout.split("\0").filter((x) => x.length > 0);
}

async function runGitApply(workspaceRoot: string, patch: string, check: boolean): Promise<{ ok: boolean; error?: string }> {
    if (!patch.trim()) return { ok: true };
    const dir = mkdtempSync(path.join(tmpdir(), "pi-draft-patch-"));
    const file = path.join(dir, "frame.patch");
    writeFileSync(file, patch, "utf8");
    try {
        const args = ["apply", "--binary", "--whitespace=nowarn"];
        if (check) args.push("--check");
        args.push(file);
        const res = await gitRun(path.resolve(workspaceRoot), args);
        if (res.code === 0) return { ok: true };
        return { ok: false, error: (res.stderr || res.stdout || "git apply 失败").trim() };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

export function checkDraftPatch(workspaceRoot: string, patch: string): Promise<{ ok: boolean; error?: string }> {
    return runGitApply(workspaceRoot, patch, true);
}

export function applyDraftPatch(workspaceRoot: string, patch: string): Promise<{ ok: boolean; error?: string }> {
    return runGitApply(workspaceRoot, patch, false);
}

/** 把草稿历史某个提交设为草稿仓库当前 HEAD */
export async function setDraftHead(workspaceRoot: string, commit: string): Promise<void> {
    const root = path.resolve(workspaceRoot);
    if (!draftRepoExists(root)) throw new Error("草稿仓库不存在");
    const repo = draftRepoDir(root);
    const sym = await gitShadow(repo, root, ["symbolic-ref", "HEAD"]);
    const ref = sym.code === 0 ? sym.stdout.trim() : "";
    const target = ref || "HEAD";
    const res = await gitShadow(repo, root, ["update-ref", target, commit]);
    if (res.code !== 0) {
        throw new Error(`更新草稿 HEAD 失败: ${(res.stderr || res.stdout || "").trim()}`);
    }
}

function proposalRefName(takeId: string): string {
    const safe = takeId.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(safe)) throw new Error(`非法 takeId: ${takeId}`);
    return `refs/pi-proposals/${safe}`;
}

export async function createDraftProposalRef(workspaceRoot: string, takeId: string, commit: string): Promise<void> {
    const root = path.resolve(workspaceRoot);
    const res = await gitShadow(draftRepoDir(root), root, ["update-ref", proposalRefName(takeId), commit]);
    if (res.code !== 0) throw new Error(`创建提案引用失败: ${(res.stderr || res.stdout || "").trim()}`);
}

export async function deleteDraftProposalRef(workspaceRoot: string, takeId: string): Promise<void> {
    const root = path.resolve(workspaceRoot);
    if (!draftRepoExists(root)) return;
    await gitShadow(draftRepoDir(root), root, ["update-ref", "-d", proposalRefName(takeId)]);
}

/** 以某个提交为基线捕获当前工作区（有差异才产生对齐提交）；返回最终 HEAD */
export async function alignDraftWorkspace(
    workspaceRoot: string,
    baseCommit: string,
    toolName = "proposal-review-align",
): Promise<string | null> {
    await setDraftHead(workspaceRoot, baseCommit);
    const res = await captureDraftSnapshot(workspaceRoot, { toolName });
    if (!res.ok || !res.changed) return readDraftHead(workspaceRoot);
    return res.commit ?? (await readDraftHead(workspaceRoot));
}

/** 把工作区从 fromCommit 的快照状态恢复到 toCommit 的状态（只动差异文件） */
export async function restoreDraftSnapshot(
    workspaceRoot: string,
    fromCommit: string,
    toCommit: string,
): Promise<{ ok: boolean; error?: string }> {
    try {
        const patch = await draftCommitPatch(workspaceRoot, fromCommit, toCommit);
        return await runGitApply(workspaceRoot, patch, false);
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

/** 完全重置草稿仓库：删除旧仓库/审核进度/元数据，并按当前工作区重建初始快照 */
export async function resetDraftRepo(workspaceRoot: string): Promise<CreateDraftResult> {
    const root = path.resolve(workspaceRoot);
    if (!(await isGitRepository(root))) {
        throw new Error("当前路径不是 Git 仓库，无法重置草稿仓库");
    }
    rmSync(draftRepoDir(root), { recursive: true, force: true });
    rmSync(path.join(workspaceDataDir(root), "reviews"), { recursive: true, force: true });
    rmSync(draftMetaPath(root), { force: true });
    return createDraftRepo(root);
}

/** 审核期临时排除文件（如新建文件空占位），避免被草稿捕获当成真实修改提交 */
export function setDraftTemporaryExcludes(workspaceRoot: string, paths: string[]): void {
    const root = path.resolve(workspaceRoot);
    if (!draftRepoExists(root)) return;
    const infoDir = path.join(draftRepoDir(root), "info");
    const excludeFile = path.join(infoDir, "exclude");
    try {
        mkdirSync(infoDir, { recursive: true });
        let content = shadowExcludeContent();
        if (paths.length > 0) {
            content += "# pi-review-placeholders\n";
            for (const rel of paths) {
                const clean = rel.replace(/\\/g, "/").replace(/^\/+/, "");
                if (clean) content += `/${clean}\n`;
            }
        }
        writeFileSync(excludeFile, content, "utf8");
    } catch {
        // ignore
    }
}
