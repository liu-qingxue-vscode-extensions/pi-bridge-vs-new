/**
 * proposal-take-review - 提案监控（大提案）的逐帧审核 UI 与状态机
 *
 * 审核期：
 *   · 草稿历史帧来自 start/end 之间的提交；线性逐帧审核；
 *   · 通过一帧 → 立即应用 patch 到工作区并自动跳到下一帧；下一帧应用前预检；
 *   · 用户拒绝 → 当前帧及之后全部未通过；
 *   · 预检失败（工作区被改到不匹配）→ 全部未决策帧未通过；
 *   · 审核期间 AI 工具修改工作区（草稿 HEAD 前移）→ 全部未决策帧未通过，AI 修改按普通流程保留；
 *   · 结束：清理被拒提交引用、与最后决策提交对齐（必要时 alignment commit）、给 AI 发审核结果消息。
 */
import * as vscode from "vscode";
import * as path from "node:path";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createVSLogger } from "../logger.js";
import { readVscodeSetting, writeVscodeSetting } from "./settings/vscode-settings.js";
import {
    alignDraftWorkspace,
    applyDraftPatch,
    checkDraftPatch,
    deleteDraftProposalRef,
    draftChangedFiles,
    draftCommitPatch,
    listDraftCommits,
    readDraftHead,
    setDraftHead,
    setDraftTemporaryExcludes,
    type DraftCommitMeta,
} from "../bridge/draft/repo.js";
import {
    parseProposalTakeEntry,
    type ProposalReviewReason,
    type ProposalReviewResult,
    type ProposalReviewStatus,
    type ProposalTakeEntry,
} from "../bridge/proposal-take.js";
import { workspaceDataDir } from "../bridge/workspace-data.js";
import { readPendingTake } from "../bridge/proposal-session.js";
import {
    formatPatchSummaryLines,
    parsePatchForDisplay,
    summarizePatch,
    truncateDescription,
} from "../bridge/draft/patch-summary.js";

const log = createVSLogger("view/proposal-take-review");
const MAX_PATCH_CHARS = 12000;

interface ReviewFrame {
    hash: string;
    parent: string;
    meta: DraftCommitMeta;
    patch: string;
    files: string[];
}

interface DiscussionEntry {
    question: string;
    answer?: string;
}

interface ReviewStateFile {
    version: 1;
    takeId: string;
    current: number;
    approvedFrames: number;
    lastDecidedCommit: string;
}

interface ActiveReview {
    takeId: string;
    workspaceRoot: string;
    startCommit: string;
    endCommit: string;
    sessionFile: string | null;
    frames: ReviewFrame[];
    current: number;
    approvedFrames: number;
    lastDecidedCommit: string;
    view: "diff" | "note";
    discussion: DiscussionEntry | undefined;
    pendingAnswer: boolean;
    /** 多文件帧当前查看的文件下标 */
    fileIndex: number;
    /** 审核期创建的临时空占位文件（新增文件帧） */
    placeholders: string[];
}

export interface ProposalTakeReviewDeps {
    controller: vscode.CommentController;
    onDiscuss: (text: string) => void | Promise<void>;
    onReviewResult: (result: ProposalReviewResult, requestModel: boolean) => void | Promise<void>;
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

function oneLine(s: string, max: number): string {
    const flat = s.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function firstHunkLine(patch: string, file: string): number | null {
    const lines = patch.split(/\r?\n/);
    let inFile = false;
    for (const line of lines) {
        if (line.startsWith("diff --git ")) {
            inFile = false;
            continue;
        }
        if (line === `+++ b/${file}`) {
            inFile = true;
            continue;
        }
        if (inFile) {
            const m = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
            if (m) {
                const n = Number(m[1]);
                return Number.isFinite(n) && n >= 1 ? n : 1;
            }
        }
    }
    return null;
}

export class ProposalTakeReview implements vscode.Disposable {
    private thread: vscode.CommentThread | undefined;
    private review: ActiveReview | undefined;
    private readonly configSub: vscode.Disposable;
    private busy = false;
    /** 当前绑定的会话文件（切会话只切换 UI，不中止审核） */
    private boundSession: string | null | undefined = undefined;

    constructor(private readonly deps: ProposalTakeReviewDeps) {
        this.configSub = vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("pi-bridge.proposal.requestOnDecision")) this.refreshThread();
        });
    }

    isActive(): boolean {
        return this.review !== undefined;
    }

    /** 收到 end 条目：加载帧链并开始逐帧审核 */
    async showTake(rawEntry: unknown, sessionFile: string | null): Promise<void> {
        const entry = parseProposalTakeEntry(rawEntry);
        if (!entry || entry.phase !== "end" || !entry.startCommit || !entry.endCommit) {
            log.warn("收到无效的提案监控结束条目，已忽略");
            return;
        }
        const old = this.review;
        if (old) await this.finishTake(old, "aborted", "superseded", "被新的提案监控大提案顶掉");
        if (sessionFile !== null || this.boundSession === undefined) this.boundSession = sessionFile;
        const root = path.resolve(entry.workspaceRoot);
        let commits: DraftCommitMeta[];
        try {
            commits = await listDraftCommits(root, entry.startCommit, entry.endCommit);
        } catch (err) {
            log.warn(`读取草稿帧失败: ${errText(err)}`);
            void vscode.window.showWarningMessage(`读取提案监控帧失败: ${errText(err)}`);
            return;
        }
        if (commits.length === 0) {
            await deleteDraftProposalRef(root, entry.takeId).catch(() => {});
            log.info(`提案监控 ${entry.takeId} 没有产生任何提交，不进入审核`);
            return;
        }
        const frames: ReviewFrame[] = [];
        let parent = entry.startCommit;
        try {
            for (const meta of commits) {
                const patch = await draftCommitPatch(root, parent, meta.hash);
                const files = await draftChangedFiles(root, parent, meta.hash);
                frames.push({ hash: meta.hash, parent, meta, patch, files });
                parent = meta.hash;
            }
            await setDraftHead(root, entry.startCommit);
        } catch (err) {
            log.warn(`准备提案监控帧失败: ${errText(err)}`);
            void vscode.window.showWarningMessage(`准备提案监控审核失败: ${errText(err)}`);
            return;
        }
        this.review = {
            takeId: entry.takeId,
            workspaceRoot: root,
            startCommit: entry.startCommit,
            endCommit: entry.endCommit,
            sessionFile,
            frames,
            current: 0,
            approvedFrames: 0,
            lastDecidedCommit: entry.startCommit,
            view: "diff",
            discussion: undefined,
            pendingAnswer: false,
            fileIndex: 0,
            placeholders: [],
        };
        this.writeReviewState(this.review);
        log.info(`提案监控 ${entry.takeId} 进入审核: ${frames.length} 帧`);
        await this.showFrame(0);
    }

    /** 被顶掉/切换单提案：未决策帧自动拒绝 */
    async supersede(reason: string): Promise<void> {
        const rv = this.review;
        if (!rv) return;
        await this.finishTake(rv, "aborted", "superseded", reason);
    }

    /** 草稿仓库被 pi 命令重置：审核中断（草稿仓库已经重建，跳过旧仓库清理） */
    async abortByReset(): Promise<void> {
        const rv = this.review;
        if (!rv) return;
        await this.finishTake(rv, "aborted", "reset", "草稿仓库已被重置", { skipDraftCleanup: true });
    }

    /**
     * 会话显示/切走：不中止审核，只切换该会话对应的审核 UI；
     * 切回来时按会话里的 take end 条目 + 评审状态文件恢复到当前帧。
     */
    async onSessionDisplayed(sessionPath: string | null): Promise<void> {
        if (this.boundSession !== undefined && sessionPath === this.boundSession) return;
        this.boundSession = sessionPath;
        if (this.review) {
            this.cleanupPlaceholders(this.review);
            this.review = undefined;
            this.disposeThread();
        }
        if (!sessionPath) return;
        const entry = readPendingTake(sessionPath);
        if (!entry) return;
        await this.resumeTake(entry, sessionPath);
    }

    /** 审核期间 AI 工具执行结束：检查草稿 HEAD 是否前移（AI 修改了工作区） */
    async onToolExecutionEnd(toolName: string): Promise<void> {
        const rv = this.review;
        if (!rv || this.busy) return;
        try {
            const head = await readDraftHead(rv.workspaceRoot);
            if (this.review !== rv) return;
            if (head && head !== rv.lastDecidedCommit) {
                await this.finishTake(
                    rv,
                    "aborted",
                    "ai_modified",
                    `审核期间 AI 工具 ${toolName} 修改了工作区`,
                );
            }
        } catch (err) {
            log.warn(`审核期间检测 AI 修改失败: ${errText(err)}`);
        }
    }

    /** 通过当前帧：应用 patch 并自动跳下一帧；最后一帧通过则全部通过 */
    async accept(): Promise<void> {
        const rv = this.review;
        if (!rv || this.busy) return;
        const frame = rv.frames[rv.current];
        if (!frame) return;
        this.busy = true;
        try {
            const added = this.addedFilesOf(frame.patch);
            for (const rel of added) {
                const abs = path.join(rv.workspaceRoot, rel);
                if (!existsSync(abs) || readFileSync(abs, "utf8") !== "") {
                    await this.finishTake(
                        rv,
                        "aborted",
                        "workspace_conflict",
                        `新增文件占位已被修改或丢失: ${rel}`,
                    );
                    return;
                }
            }
            if (rv.placeholders.length > 0) this.cleanupPlaceholders(rv);
            const chk = await checkDraftPatch(rv.workspaceRoot, frame.patch);
            if (!chk.ok) {
                await this.finishTake(
                    rv,
                    "aborted",
                    "workspace_conflict",
                    `第 ${rv.current + 1} 个小提案无法应用：${chk.error ?? "工作区内容不匹配"}`,
                );
                return;
            }
            const app = await applyDraftPatch(rv.workspaceRoot, frame.patch);
            if (!app.ok) {
                await this.finishTake(
                    rv,
                    "aborted",
                    "workspace_conflict",
                    `第 ${rv.current + 1} 个小提案应用失败：${app.error ?? "git apply 失败"}`,
                );
                return;
            }
            await setDraftHead(rv.workspaceRoot, frame.hash);
            rv.lastDecidedCommit = frame.hash;
            rv.approvedFrames = rv.current + 1;
            rv.current += 1;
            this.writeReviewState(rv);
            if (rv.current >= rv.frames.length) {
                await this.finishTake(rv, "approved", "all_approved", null);
                return;
            }
            await this.showFrame(rv.current);
        } catch (err) {
            log.error(`通过小提案失败: ${errText(err)}`);
            await this.finishTake(rv, "aborted", "repo_error", `应用小提案异常: ${errText(err)}`);
        } finally {
            this.busy = false;
        }
    }

    /** 拒绝当前帧：当前帧及之后全部未通过 */
    async reject(): Promise<void> {
        const rv = this.review;
        if (!rv || this.busy) return;
        const from = rv.current + 1;
        await this.finishTake(rv, "rejected", "user_rejected", `用户拒绝第 ${from} 个小提案`);
    }

    toggleView(): void {
        if (!this.review) return;
        this.review.view = this.review.view === "diff" ? "note" : "diff";
        this.refreshThread();
    }

    async toggleRequestOnDecision(): Promise<void> {
        const cur = readVscodeSetting("pi-bridge.proposal.requestOnDecision", true) === true;
        try {
            await writeVscodeSetting("pi-bridge.proposal.requestOnDecision", !cur);
        } catch (err) {
            log.error(`切换提案决策后请求设置失败: ${errText(err)}`);
            void vscode.window.showWarningMessage(`切换设置失败: ${errText(err)}`);
            return;
        }
        this.refreshThread();
    }

    handleReply(thread: vscode.CommentThread, text: string): void {
        const rv = this.review;
        if (!rv || !this.thread || thread !== this.thread) return;
        const q = text.trim();
        if (!q) return;
        rv.discussion = { question: q };
        rv.pendingAnswer = true;
        rv.view = "diff";
        this.refreshThread();
        log.info(`大提案讨论提问: ${q.slice(0, 60)}`);
        try {
            const r = this.deps.onDiscuss(q);
            if (r instanceof Promise) void r.catch((err) => log.error(`发送讨论问题失败: ${errText(err)}`));
        } catch (err) {
            log.error(`发送讨论问题失败: ${errText(err)}`);
        }
    }

    abortPendingDiscussion(): void {
        if (!this.review?.pendingAnswer) return;
        this.review.pendingAnswer = false;
        log.info("大提案讨论被中断，已清除等待中的回答");
    }

    answerPendingDiscussion(text: string): void {
        const rv = this.review;
        if (!rv || !rv.pendingAnswer) return;
        rv.pendingAnswer = false;
        const entry = rv.discussion;
        const answer = text.trim();
        if (!entry || !answer) return;
        entry.answer = answer;
        rv.view = "diff";
        this.refreshThread();
    }

    /** 讨论用精简上下文（复制到剪贴板，用户可自行删减后再粘贴） */
    getInjectContext(): string | null {
        const rv = this.review;
        if (!rv) return null;
        const frame = rv.frames[rv.current];
        if (!frame) return null;
        const lines = [`小提案 ${rv.current + 1}/${rv.frames.length} · ${frame.meta.toolName}`];
        const fileLines = formatPatchSummaryLines(frame.patch);
        if (fileLines.length) lines.push(...fileLines);
        else if (frame.files.length) lines.push(frame.files.join(", "));
        const desc = truncateDescription(frame.meta.proposalDescription);
        if (desc) lines.push(`描述: ${desc}`);
        return lines.join("\n");
    }

    dispose(): void {
        this.configSub.dispose();
        this.disposeThread();
        this.review = undefined;
    }

    // ── 内部 ──

    private addedFilesOf(patch: string): string[] {
        return summarizePatch(patch)
            .filter((f) => f.kind === "added")
            .map((f) => f.file);
    }

    private cleanupPlaceholders(rv: ActiveReview): void {
        if (rv.placeholders.length === 0) return;
        for (const rel of rv.placeholders) {
            const abs = path.join(rv.workspaceRoot, rel);
            try {
                if (existsSync(abs) && readFileSync(abs, "utf8") === "") unlinkSync(abs);
            } catch {
                // ignore
            }
        }
        rv.placeholders = [];
        setDraftTemporaryExcludes(rv.workspaceRoot, []);
    }

    private currentFileOf(rv: ActiveReview, frame: ReviewFrame): string {
        if (frame.files.length === 0) return "";
        const idx = Math.max(0, Math.min(rv.fileIndex, frame.files.length - 1));
        rv.fileIndex = idx;
        return frame.files[idx];
    }

    async nextFile(): Promise<void> {
        await this.switchFile(1);
    }

    async prevFile(): Promise<void> {
        await this.switchFile(-1);
    }

    private async switchFile(delta: number): Promise<void> {
        const rv = this.review;
        if (!rv || this.busy) return;
        const frame = rv.frames[rv.current];
        if (!frame || frame.files.length <= 1) return;
        const next = rv.fileIndex + delta;
        if (next < 0 || next >= frame.files.length) return;
        rv.fileIndex = next;
        this.disposeThread(false);
        await this.showCurrentFile(rv);
    }

    /** 为当前文件创建评论线程并打开（新增文件已提前创建空占位） */
    private async showCurrentFile(rv: ActiveReview): Promise<void> {
        if (this.review !== rv) return;
        const frame = rv.frames[rv.current];
        if (!frame) return;
        const relFile = this.currentFileOf(rv, frame);
        if (!relFile) {
            await this.finishTake(rv, "aborted", "repo_error", "帧没有可显示的文件");
            return;
        }
        const uri = vscode.Uri.file(path.join(rv.workspaceRoot, relFile));
        let doc: vscode.TextDocument | undefined;
        try {
            doc = await vscode.workspace.openTextDocument(uri);
        } catch {
            doc = undefined;
        }
        if (this.review !== rv) return;
        const hunkLine = firstHunkLine(frame.patch, relFile) ?? 1;
        const line = doc
            ? Math.max(0, Math.min(hunkLine - 1, Math.max(0, doc.lineCount - 1)))
            : 0;
        const lineText = doc && doc.lineCount > 0 ? doc.lineAt(line).text : "";
        const range = new vscode.Range(line, 0, line, lineText.length);
        let thread: vscode.CommentThread;
        try {
            thread = this.deps.controller.createCommentThread(uri, range, []);
        } catch (err) {
            await this.finishTake(rv, "aborted", "repo_error", `无法显示帧文件 ${relFile}: ${errText(err)}`);
            return;
        }
        thread.canReply = true;
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
        this.thread = thread;
        this.refreshThread();
        if (doc) {
            try {
                const editor = await vscode.window.showTextDocument(doc, {
                    preview: false,
                    selection: new vscode.Range(line, 0, line, 0),
                });
                editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
            } catch {
                // 跳不过去不影响审核
            }
        }
    }

    private async showFrame(index: number): Promise<void> {
        const rv = this.review;
        if (!rv) return;
        const frame = rv.frames[index];
        if (!frame) return;
        this.cleanupPlaceholders(rv);
        const chk = await checkDraftPatch(rv.workspaceRoot, frame.patch);
        if (this.review !== rv) return;
        if (!chk.ok) {
            await this.finishTake(
                rv,
                "aborted",
                "workspace_conflict",
                `第 ${index + 1} 个小提案无法应用：${chk.error ?? "工作区内容不匹配"}`,
            );
            return;
        }
        const added = this.addedFilesOf(frame.patch);
        for (const rel of added) {
            const abs = path.join(rv.workspaceRoot, rel);
            if (existsSync(abs)) {
                await this.finishTake(rv, "aborted", "workspace_conflict", `新增文件已存在: ${rel}`);
                return;
            }
        }
        for (const rel of added) {
            const abs = path.join(rv.workspaceRoot, rel);
            try {
                mkdirSync(path.dirname(abs), { recursive: true });
                writeFileSync(abs, "", "utf8");
                rv.placeholders.push(rel);
            } catch (err) {
                this.cleanupPlaceholders(rv);
                await this.finishTake(rv, "aborted", "repo_error", `创建新增文件占位失败 ${rel}: ${errText(err)}`);
                return;
            }
        }
        setDraftTemporaryExcludes(rv.workspaceRoot, rv.placeholders);
        rv.fileIndex = 0;
        this.disposeThread();
        rv.discussion = undefined;
        rv.pendingAnswer = false;
        rv.view = "diff";
        await this.showCurrentFile(rv);
    }

    private reviewStatePath(workspaceRoot: string, takeId: string): string {
        const safe = /^[A-Za-z0-9._-]+$/.test(takeId) ? takeId : "take";
        return path.join(workspaceDataDir(workspaceRoot), "reviews", `${safe}.json`);
    }

    private writeReviewState(rv: ActiveReview): void {
        try {
            const file = this.reviewStatePath(rv.workspaceRoot, rv.takeId);
            mkdirSync(path.dirname(file), { recursive: true });
            const state: ReviewStateFile = {
                version: 1,
                takeId: rv.takeId,
                current: rv.current,
                approvedFrames: rv.approvedFrames,
                lastDecidedCommit: rv.lastDecidedCommit,
            };
            const tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}`;
            writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
            renameSync(tmp, file);
        } catch (err) {
            log.warn(`保存审核进度失败: ${errText(err)}`);
        }
    }

    private readReviewState(root: string, takeId: string): ReviewStateFile | null {
        try {
            const raw: unknown = JSON.parse(readFileSync(this.reviewStatePath(root, takeId), "utf8"));
            if (!raw || typeof raw !== "object") return null;
            const version = Object.getOwnPropertyDescriptor(raw, "version")?.value;
            const current = Object.getOwnPropertyDescriptor(raw, "current")?.value;
            const approvedFrames = Object.getOwnPropertyDescriptor(raw, "approvedFrames")?.value;
            const lastDecidedCommit = Object.getOwnPropertyDescriptor(raw, "lastDecidedCommit")?.value;
            if (version !== 1) return null;
            if (typeof current !== "number" || !Number.isInteger(current) || current < 0) return null;
            if (typeof approvedFrames !== "number" || !Number.isInteger(approvedFrames) || approvedFrames < 0) {
                return null;
            }
            if (typeof lastDecidedCommit !== "string" || !lastDecidedCommit) return null;
            return { version: 1, takeId, current, approvedFrames, lastDecidedCommit };
        } catch {
            return null;
        }
    }

    private removeReviewState(root: string, takeId: string): void {
        try {
            rmSync(this.reviewStatePath(root, takeId), { force: true });
        } catch {
            // ignore
        }
    }

    private async resumeTake(entry: ProposalTakeEntry, sessionFile: string): Promise<void> {
        if (!entry.startCommit || !entry.endCommit) return;
        const root = path.resolve(entry.workspaceRoot);
        let commits: DraftCommitMeta[];
        try {
            commits = await listDraftCommits(root, entry.startCommit, entry.endCommit);
        } catch (err) {
            log.warn(`恢复提案监控帧失败: ${errText(err)}`);
            return;
        }
        if (commits.length === 0) return;
        const frames: ReviewFrame[] = [];
        let parent = entry.startCommit;
        try {
            for (const meta of commits) {
                const patch = await draftCommitPatch(root, parent, meta.hash);
                const files = await draftChangedFiles(root, parent, meta.hash);
                frames.push({ hash: meta.hash, parent, meta, patch, files });
                parent = meta.hash;
            }
        } catch (err) {
            log.warn(`恢复提案监控 patch 失败: ${errText(err)}`);
            return;
        }
        const state = this.readReviewState(root, entry.takeId);
        const current = Math.max(0, Math.min(state?.current ?? 0, frames.length - 1));
        const approvedFrames = Math.max(0, Math.min(state?.approvedFrames ?? 0, current));
        const lastDecidedCommit = state?.lastDecidedCommit ?? entry.startCommit;
        this.review = {
            takeId: entry.takeId,
            workspaceRoot: root,
            startCommit: entry.startCommit,
            endCommit: entry.endCommit,
            sessionFile,
            frames,
            current,
            approvedFrames,
            lastDecidedCommit,
            view: "diff",
            discussion: undefined,
            pendingAnswer: false,
            fileIndex: 0,
            placeholders: [],
        };
        this.writeReviewState(this.review);
        log.info(`恢复提案监控审核 ${entry.takeId}: 第 ${current + 1}/${frames.length} 帧`);
        await this.showFrame(current);
    }

    private async finishTake(
        rv: ActiveReview,
        status: ProposalReviewStatus,
        reason: ProposalReviewReason,
        detail: string | null,
        opts?: { skipDraftCleanup?: boolean },
    ): Promise<void> {
        if (this.review !== rv) return;
        this.review = undefined;
        this.disposeThread();
        this.cleanupPlaceholders(rv);
        const total = rv.frames.length;
        const approved = rv.approvedFrames;
        const rejected = Math.max(0, total - approved);
        let alignmentCommit: string | null = null;
        if (!opts?.skipDraftCleanup) {
            try {
                if (reason === "ai_modified") {
                    const head = await readDraftHead(rv.workspaceRoot);
                    alignmentCommit =
                        head && head !== rv.lastDecidedCommit
                            ? head
                            : await alignDraftWorkspace(rv.workspaceRoot, rv.lastDecidedCommit);
                } else {
                    alignmentCommit = await alignDraftWorkspace(rv.workspaceRoot, rv.lastDecidedCommit);
                }
            } catch (err) {
                log.warn(`审核结束对齐草稿仓库失败(${rv.takeId}): ${errText(err)}`);
            }
            await deleteDraftProposalRef(rv.workspaceRoot, rv.takeId).catch((err) => {
                log.warn(`清理提案引用失败(${rv.takeId}): ${errText(err)}`);
            });
        }
        const align = alignmentCommit && alignmentCommit !== rv.lastDecidedCommit ? alignmentCommit : null;
        const result: ProposalReviewResult = {
            takeId: rv.takeId,
            status,
            reason,
            totalFrames: total,
            approvedFrames: approved,
            rejectedFrames: rejected,
            rejectedFrom: rejected > 0 ? approved + 1 : null,
            lastDecidedCommit: rv.lastDecidedCommit,
            alignmentCommit: align,
            detail,
            at: Date.now(),
        };
        if (status === "aborted") {
            void vscode.window.showWarningMessage(`提案审核中止：${detail ?? reason}（未决策帧已全部按未通过处理）`);
        }
        log.info(
            `提案监控审核结束(${rv.takeId}): status=${status} reason=${reason} ` +
                `approved=${approved}/${total} alignment=${align ?? "none"}`,
        );
        const requestModel = readVscodeSetting("pi-bridge.proposal.requestOnDecision", true) === true;
        try {
            const r = this.deps.onReviewResult(result, requestModel);
            if (r instanceof Promise) {
                await r.catch((err) => log.error(`发送审核结果失败: ${errText(err)}`));
            }
        } catch (err) {
            log.error(`发送审核结果失败: ${errText(err)}`);
        }
        this.removeReviewState(rv.workspaceRoot, rv.takeId);
    }

    private disposeThread(clearDiscussion = true): void {
        const t = this.thread;
        this.thread = undefined;
        if (t) t.dispose();
        if (this.review && clearDiscussion) {
            this.review.discussion = undefined;
            this.review.pendingAnswer = false;
        }
    }

    private refreshThread(): void {
        const rv = this.review;
        const thread = this.thread;
        if (!rv || !thread) return;
        const frame = rv.frames[rv.current];
        if (!frame) return;
        const desc = frame.meta.proposalDescription ? ` · ${oneLine(frame.meta.proposalDescription, 30)}` : "";
        const fileTag =
            frame.files.length > 1
                ? ` · [${rv.fileIndex + 1}/${frame.files.length}] ${frame.files[rv.fileIndex] ?? ""}`
                : "";
        thread.label = `小提案 ${rv.current + 1}/${rv.frames.length} · ${frame.meta.toolName}${fileTag}${desc}`;
        let cv = "pi-bridge-proposal-ready";
        if (frame.files.length > 1) {
            if (rv.fileIndex === 0) cv = "pi-bridge-proposal-ready-multi-first";
            else if (rv.fileIndex >= frame.files.length - 1) cv = "pi-bridge-proposal-ready-multi-last";
            else cv = "pi-bridge-proposal-ready-multi-mid";
        }
        thread.contextValue = cv;
        thread.comments = this.buildComments(rv, frame);
    }

    private buildComments(rv: ActiveReview, frame: ReviewFrame): vscode.Comment[] {
        const out: vscode.Comment[] = [
            { author: { name: "Pi" }, mode: vscode.CommentMode.Preview, body: this.buildBody(rv, frame) },
        ];
        if (rv.view === "diff" && rv.discussion) {
            const d = rv.discussion;
            const q = new vscode.MarkdownString();
            q.appendText(d.question);
            out.push({ author: { name: "你" }, mode: vscode.CommentMode.Preview, body: q });
            if (d.answer) {
                const a = new vscode.MarkdownString();
                a.appendMarkdown(d.answer);
                out.push({ author: { name: "Pi" }, mode: vscode.CommentMode.Preview, body: a });
            }
        }
        return out;
    }

    private buildBody(rv: ActiveReview, frame: ReviewFrame): vscode.MarkdownString {
        const md = new vscode.MarkdownString();
        md.supportThemeIcons = true;
        md.isTrusted = {
            enabledCommands: [
                "pi-bridge.proposalToggleView",
                "pi-bridge.proposalToggleRequest",
                "pi-bridge.proposalInjectContext",
            ],
        };
        const next = rv.view === "diff" ? "说明" : "Diff";
        const cur = rv.view === "diff" ? "Diff" : "说明";
        const requestOn = readVscodeSetting("pi-bridge.proposal.requestOnDecision", true) === true;
        const requestLabel = requestOn ? "决策后不自动发请求" : "决策后立即发请求";
        md.appendMarkdown(
            `[当前：${cur} · 点此切到${next}](command:pi-bridge.proposalToggleView)` +
                ` | [${requestLabel}](command:pi-bridge.proposalToggleRequest)` +
                ` | [插入上下文](command:pi-bridge.proposalInjectContext)\n\n`,
        );
        const currentFile = this.currentFileOf(rv, frame);
        if (rv.view === "note") {
            const files = frame.files.length
                ? frame.files.map((f) => `\`${f}\``).join("、")
                : "（无文件变化）";
            md.appendMarkdown(`文件：${files}\n\n`);
            const desc = frame.meta.proposalDescription;
            // 描述独立成段，保证其中 Markdown 标题/列表/加粗正常渲染
            md.appendMarkdown("**提案描述：**\n\n");
            md.appendMarkdown(`${desc ? desc : "（无）"}\n\n`);
            if (frame.meta.isError) md.appendMarkdown("（工具调用报错）\n\n");
        } else {
            const displayFiles = parsePatchForDisplay(frame.patch);
            const chosen =
                displayFiles.find((f) => f.file === currentFile) ??
                displayFiles[rv.fileIndex] ??
                displayFiles[0];
            if (!chosen || chosen.lines.length === 0) {
                md.appendMarkdown("（无文本变化）");
            } else {
                const body =
                    chosen.lines.join("\n").length > MAX_PATCH_CHARS
                        ? `${chosen.lines.join("\n").slice(0, MAX_PATCH_CHARS)}\n…(patch 过长，已截断)`
                        : chosen.lines.join("\n");
                md.appendCodeblock(body.trimEnd(), "diff");
            }
        }
        // 底部统一留一行空白，避免横向滚动条遮挡最后几行（不区分说明/Diff 视图）
        md.appendMarkdown("\n\n&nbsp;");
        return md;
    }
}
