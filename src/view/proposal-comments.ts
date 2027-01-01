/**
 * proposal-comments - 提案的编辑器 UI 与生命周期（按会话恢复，宿主侧不另存副本）
 *
 * [规则]
 *   · 提案持久化在 pi 会话 JSONL（vs-proposal / vs-proposal-decision）；切会话时从会话文件恢复
 *   · 每个会话最多一个待审提案：新提案直接替换同会话旧提案（旧评论线程/讨论作废）
 *   · 评论线程挂在真实文件的目标行范围上；创建时校验文件哈希，文件变了标失效
 *   · 讨论：评论里提问 → 宿主按普通 prompt 发给 pi；只保留/显示最新一轮问答
 *   · 接受：扩展用 WorkspaceEdit 精确应用已审 diff（保留撤销），不用模型重做
 */
import * as vscode from "vscode";
import * as path from "node:path";
import { createVSLogger } from "../logger.js";
import { readVscodeSetting, writeVscodeSetting } from "./settings/vscode-settings.js";
import { readPendingProposal } from "../bridge/proposal-session.js";
import {
    applyProposal,
    buildDiff,
    hashText,
    type ProposalDecision,
    type ProposalPayload,
} from "../bridge/proposal.js";
import { truncateDescription } from "../bridge/draft/patch-summary.js";

const CONTROLLER_ID = "pi-bridge-proposal";
const log = createVSLogger("view/proposal");

interface DiscussionEntry {
    question: string;
    answer?: string;
}

export interface ProposalCommentsDeps {
    /** 工作区根目录 */
    root: string;
    /** 用户在评论里提问 → 按普通 prompt 发给 pi */
    onDiscuss: (text: string) => void | Promise<void>;
    /** 用户接受/拒绝 → 把决定注入 pi 上下文（是否触发模型请求由设置决定） */
    onDecision: (decision: ProposalDecision) => void | Promise<void>;
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

export class ProposalComments implements vscode.Disposable {
    private readonly controller: vscode.CommentController;
    private readonly watchSub: vscode.Disposable;
    private readonly configSub: vscode.Disposable;
    private thread: vscode.CommentThread | undefined;
    private docUri: vscode.Uri | undefined;
    private current: ProposalPayload | null = null;
    private invalid: string | undefined;
    /** 只保留最新一轮讨论 */
    private discussion: DiscussionEntry | undefined;
    private pendingAnswer = false;
    /** 当前卡片绑定的会话文件（每个会话最多一个待审提案） */
    private boundSession: string | null = null;
    /** 本进程内已决策的提案 id，防止决策落盘前的恢复竞态 */
    private readonly decided = new Set<string>();
    private revalidateTimer: NodeJS.Timeout | undefined;
    private applying = false;
    /** 评论正文当前视图：说明 / Diff（互斥 tab） */
    private view: "diff" | "note" = "diff";
    /** 异步 show 的轮次（避免旧的 openTextDocument 回来覆盖新提案） */
    private showSeq = 0;

    constructor(private readonly deps: ProposalCommentsDeps) {
        this.controller = vscode.comments.createCommentController(CONTROLLER_ID, "Pi 代码提案");
        this.controller.options = {
            prompt: "对提案提问（普通对话，不影响接受/拒绝）",
            placeHolder: "输入问题...",
        };
        this.controller.commentingRangeProvider = { provideCommentingRanges: () => [] };

        this.watchSub = vscode.workspace.onDidChangeTextDocument((e) => {
            if (!this.current || this.applying || !this.docUri) return;
            if (e.document.uri.toString() !== this.docUri.toString()) return;
            if (this.revalidateTimer) clearTimeout(this.revalidateTimer);
            this.revalidateTimer = setTimeout(() => this.revalidate(e.document), 200);
        });
        this.configSub = vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("pi-bridge.proposal.requestOnDecision")) this.refreshThread();
        });
    }

    private absPath(file: string): string {
        return path.resolve(this.deps.root, file);
    }

    /** 当前提案 id（标题栏命令没有参数时用它兜底） */
    getCurrentProposalId(): string | undefined {
        return this.current?.proposalId;
    }

    /** 与其他提案 UI 共用同一个 CommentController（菜单 when 条件按它匹配） */
    getCommentController(): vscode.CommentController {
        return this.controller;
    }

    isActive(): boolean {
        return this.current !== null;
    }

    /** 被新提案/大提案顶掉：自动按拒绝处理并通知 */
    async supersede(reason: string): Promise<void> {
        if (!this.current) return;
        log.info(`单提案被顶掉，自动拒绝: ${this.current.proposalId} (${reason})`);
        void vscode.window.showWarningMessage(`之前的单提案被顶掉了，已自动按拒绝处理：${reason}`);
        await this.autoRejectCurrent(reason);
    }

    private async autoRejectCurrent(reason: string): Promise<void> {
        const p = this.current;
        if (!p) return;
        if (p.mode === "create") await this.removeCreatedFile(p);
        this.decided.add(p.proposalId);
        this.emitDecision(p, "rejected", reason);
        this.finish();
    }

    /** 讨论用精简上下文（复制到剪贴板，用户可自行删减后再粘贴） */
    getInjectContext(): string | null {
        const p = this.current;
        if (!p) return null;
        const lines: string[] = [];
        if (p.mode === "create") {
            const count = p.newText === "" ? 0 : p.newText.replace(/\n$/, "").split("\n").length;
            lines.push(`${p.file}（新建，${count} 行）`);
        } else {
            const range = p.startLine === p.endLine ? `${p.startLine}` : `${p.startLine}-${p.endLine}`;
            lines.push(`${p.file}:${range}（修改）`);
        }
        const desc = truncateDescription(p.explanation);
        if (desc) lines.push(`描述: ${desc}`);
        return lines.join("\n");
    }

    /** 显示某会话的待审提案（会话加载/切换时从会话 JSONL 恢复） */
    async onSessionDisplayed(sessionFile: string | null): Promise<void> {
        if (sessionFile === this.boundSession) return;
        this.boundSession = sessionFile;
        this.disposeThread();
        this.current = null;
        this.discussion = undefined;
        this.pendingAnswer = false;
        this.invalid = undefined;
        if (!sessionFile) return;
        const pending = readPendingProposal(sessionFile);
        if (!pending || this.decided.has(pending.proposalId)) return;
        log.info(`从会话恢复待审提案 ${pending.proposalId}: ${pending.file}`);
        await this.show(pending, sessionFile, { restore: true });
    }

    /** 新提案到达：替换旧提案并展示评论线程 */
    async show(
        p: ProposalPayload,
        sessionFile: string | null = this.boundSession,
        opts?: { restore?: boolean },
    ): Promise<void> {
        const seq = ++this.showSeq;
        // 全局单例：新单提案顶掉旧单提案（自动拒绝并通知）
        if (this.current) {
            const old = this.current;
            log.info(`新单提案 ${p.proposalId} 顶掉旧单提案 ${old.proposalId}`);
            void vscode.window.showWarningMessage(
                `之前的单提案（${old.proposalId}）被新提案顶掉，已自动按拒绝处理。`,
            );
            await this.autoRejectCurrent(`被新的单提案 ${p.proposalId} 顶掉`);
        }
        const sameSession = sessionFile === this.boundSession;
        this.disposeThread();
        this.current = p;
        this.boundSession = sessionFile;
        this.view = "diff";

        const uri = vscode.Uri.file(this.absPath(p.file));
        if (p.mode === "create") {
            // 新建文件提案：先把文件建出来，评论线程才能挂在真实文件上审核
            let exists = false;
            try {
                await vscode.workspace.fs.stat(uri);
                exists = true;
            } catch {
                // 不存在才创建
            }
            if (exists && !opts?.restore) {
                log.warn(`新建文件提案目标已存在: ${p.file}`);
                void vscode.window.showWarningMessage(`新建文件提案失败：文件已存在 ${p.file}`);
                this.current = null;
                return;
            }
            if (!exists) {
                try {
                    await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(this.absPath(p.file))));
                    await vscode.workspace.fs.writeFile(uri, Buffer.from(p.newText, "utf8"));
                } catch (err) {
                    log.warn(`创建提案文件失败 ${p.file}: ${errText(err)}`);
                    void vscode.window.showWarningMessage(`创建提案文件失败: ${p.file}`);
                    this.current = null;
                    return;
                }
            }
        }

        let doc: vscode.TextDocument;
        try {
            doc = await vscode.workspace.openTextDocument(uri);
        } catch (err) {
            log.warn(`打开提案文件失败 ${p.file}: ${errText(err)}`);
            void vscode.window.showWarningMessage(`打开提案文件失败: ${p.file}`);
            if (p.mode === "create") await this.removeCreatedFile(p);
            return;
        }
        if (seq !== this.showSeq || !this.current || this.current.proposalId !== p.proposalId) return;

        this.docUri = uri;
        const raw = doc.getText();
        // create 的 baseHash 是提案内容；用户改动新文件仍可接受，不做失效判定
        if (p.mode === "edit" && hashText(raw) !== p.baseHash) {
            this.invalid = "文件内容已变化，此提案可能已失效";
        }

        const lastLine = Math.max(0, Math.min(p.endLine - 1, doc.lineCount - 1));
        const firstLine = Math.max(0, Math.min(p.startLine - 1, lastLine));
        const lineText = doc.lineAt(lastLine).text;
        const range = new vscode.Range(firstLine, 0, lastLine, lineText.length);

        const thread = this.controller.createCommentThread(uri, range, []);
        thread.canReply = true;
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
        this.thread = thread;
        this.refreshThread();

        log.info(
            p.mode === "create"
                ? `收到新建文件提案 ${p.proposalId}: ${p.file}`
                : `收到提案 ${p.proposalId}: ${p.file}:${p.startLine}-${p.endLine}`,
        );

        // 新提案总是跳到目标位置（旧 autoReveal 设置已删除）
        try {
            const editor = await vscode.window.showTextDocument(doc, {
                preview: false,
                selection: new vscode.Range(firstLine, 0, firstLine, 0),
            });
            editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        } catch {
            // 跳不过去不影响提案本身
        }
    }

    /** 切换评论正文视图（说明 / Diff 互斥切换） */
    toggleView(): void {
        if (!this.current) return;
        this.view = this.view === "diff" ? "note" : "diff";
        this.refreshThread();
    }

    /** 切换决策后是否立刻发起模型请求（写回 VS Code 设置） */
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

    /** 用户在评论线程里发了一条讨论问题 */
    handleReply(thread: vscode.CommentThread, text: string): void {
        if (!this.thread || thread !== this.thread || !this.current) return;
        const q = text.trim();
        if (!q) return;
        this.discussion = { question: q };
        this.pendingAnswer = true;
        // 只保留最新一轮；讨论只在 Diff 视图显示，新提问自动切到 Diff
        this.view = "diff";
        this.refreshThread();
        log.info(`提案讨论提问: ${q.slice(0, 60)}`);
        try {
            const r = this.deps.onDiscuss(q);
            if (r instanceof Promise) {
                void r.catch((err: unknown) => log.error(`发送讨论问题失败: ${errText(err)}`));
            }
        } catch (err) {
            log.error(`发送讨论问题失败: ${errText(err)}`);
        }
    }

    /** 本轮被中断：丢弃尚未回答的讨论等待（避免下一轮回答错挂） */
    abortPendingDiscussion(): void {
        if (!this.pendingAnswer) return;
        this.pendingAnswer = false;
        log.info("提案讨论被中断，已清除等待中的回答");
    }

    /** 一轮普通对话结束：把最后一条 assistant 正文回填到最新讨论轮次 */
    answerPendingDiscussion(text: string): void {
        if (!this.current || !this.pendingAnswer) return;
        this.pendingAnswer = false;
        const entry = this.discussion;
        const answer = text.trim();
        if (!entry || !answer) {
            log.warn("提案讨论结束但没有可回填的 assistant 文本");
            return;
        }
        entry.answer = answer;
        // 回答到达：自动切到 Diff，展示当前最新讨论轮次
        this.view = "diff";
        this.refreshThread();
    }

    /** 接受：扩展精确应用已审 diff（保留 VS Code 撤销） */
    async accept(proposalId: string): Promise<void> {
        const p = this.current;
        if (!p || p.proposalId !== proposalId) return;
        const uri = vscode.Uri.file(this.absPath(p.file));
        if (p.mode === "create") {
            try {
                const doc = await vscode.workspace.openTextDocument(uri);
                if (doc.isDirty) await doc.save();
            } catch (err) {
                log.warn(`接受新建文件提案失败(${p.proposalId}): ${errText(err)}`);
                void vscode.window.showWarningMessage(`接受提案失败: 新建文件已不存在或被移动`);
                return;
            }
            log.info(`提案 ${p.proposalId} 已接受，保留新建文件 ${p.file}`);
            this.decided.add(p.proposalId);
            this.emitDecision(p, "accepted");
            this.finish();
            return;
        }
        try {
            const doc = await vscode.workspace.openTextDocument(uri);
            const raw = doc.getText();
            const res = applyProposal(raw, p);
            if (!res.ok) {
                this.invalid = res.error;
                this.refreshThread();
                void vscode.window.showWarningMessage(res.error);
                log.warn(`接受提案失败(${p.proposalId}): ${res.error}`);
                return;
            }

            this.applying = true;
            let applied = false;
            try {
                const edit = new vscode.WorkspaceEdit();
                edit.replace(
                    uri,
                    new vscode.Range(doc.positionAt(0), doc.positionAt(raw.length)),
                    res.text,
                );
                applied = await vscode.workspace.applyEdit(edit);
            } finally {
                this.applying = false;
            }
            if (!applied) {
                void vscode.window.showWarningMessage("VS Code 拒绝了这个编辑");
                return;
            }
            try {
                await doc.save();
            } catch (err) {
                log.warn(`提案已写入但保存失败: ${errText(err)}`);
                void vscode.window.showWarningMessage(`已修改但保存失败: ${errText(err)}`);
            }
            log.info(`提案 ${p.proposalId} 已接受并写入 ${p.file}`);
            this.decided.add(p.proposalId);
            this.emitDecision(p, "accepted");
            this.finish();
        } catch (err) {
            log.error(`接受提案异常: ${errText(err)}`);
            void vscode.window.showWarningMessage(`接受提案失败: ${errText(err)}`);
        }
    }

    /** 拒绝：关闭线程；新建文件提案会同时删除创建出来的文件 */
    async reject(proposalId: string): Promise<void> {
        const p = this.current;
        if (!p || p.proposalId !== proposalId) return;
        log.info(`提案 ${p.proposalId} 已拒绝`);
        if (p.mode === "create") await this.removeCreatedFile(p);
        this.decided.add(p.proposalId);
        this.emitDecision(p, "rejected");
        this.finish();
    }

    dispose(): void {
        this.showSeq++;
        if (this.revalidateTimer) clearTimeout(this.revalidateTimer);
        this.disposeThread();
        this.current = null;
        this.watchSub.dispose();
        this.configSub.dispose();
        this.controller.dispose();
    }

    // ── 内部 ──

    private emitDecision(p: ProposalPayload, decision: "accepted" | "rejected", reason?: string): void {
        const d: ProposalDecision = {
            proposalId: p.proposalId,
            mode: p.mode,
            decision,
            file: p.file,
            startLine: p.startLine,
            endLine: p.endLine,
            explanation: p.explanation,
            ...(reason ? { reason } : {}),
            at: Date.now(),
        };
        try {
            const r = this.deps.onDecision(d);
            if (r instanceof Promise) {
                void r.catch((err: unknown) => log.error(`发送提案决定失败: ${errText(err)}`));
            }
        } catch (err) {
            log.error(`发送提案决定失败: ${errText(err)}`);
        }
    }

    private finish(): void {
        this.disposeThread();
        this.current = null;
    }

    private disposeThread(): void {
        const t = this.thread;
        this.thread = undefined;
        this.docUri = undefined;
        this.discussion = undefined;
        this.pendingAnswer = false;
        this.invalid = undefined;
        if (t) t.dispose();
    }

    /** 删除新建文件提案创建出来的文件（拒绝或被替换时调用） */
    private async removeCreatedFile(p: ProposalPayload): Promise<void> {
        const uri = vscode.Uri.file(this.absPath(p.file));
        try {
            await vscode.workspace.fs.stat(uri);
        } catch {
            return; // 文件已不存在（用户手动删了），无需再删
        }
        try {
            await vscode.workspace.fs.delete(uri, { useTrash: false });
            log.info(`已删除新建文件 ${p.file}`);
        } catch (err) {
            log.warn(`删除新建文件失败 ${p.file}: ${errText(err)}`);
            void vscode.window.showWarningMessage(`删除新建文件失败: ${p.file}`);
        }
    }

    private refreshThread(): void {
        if (!this.thread || !this.current) return;
        this.thread.label =
            this.current.mode === "create"
                ? `${this.current.file} · 新建文件`
                : `${this.current.file}:${this.current.startLine}-${this.current.endLine}`;
        this.thread.contextValue = `pi-bridge-proposal-${this.invalid ? "invalid" : "ready"}`;
        this.thread.comments = this.buildComments();
    }

    private buildComments(): vscode.Comment[] {
        const out: vscode.Comment[] = [
            {
                author: { name: "Pi" },
                mode: vscode.CommentMode.Preview,
                body: this.buildBody(),
            },
        ];
        // 讨论只显示在 Diff 视图；只保存/显示最新一轮
        if (this.view === "diff" && this.discussion) {
            const d = this.discussion;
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

    private buildBody(): vscode.MarkdownString {
        const p = this.current;
        const md = new vscode.MarkdownString();
        md.supportThemeIcons = true;
        md.isTrusted = {
            enabledCommands: [
                "pi-bridge.proposalToggleView",
                "pi-bridge.proposalToggleRequest",
                "pi-bridge.proposalInjectContext",
            ],
        };
        if (!p) return md;

        const next = this.view === "diff" ? "说明" : "Diff";
        const cur = this.view === "diff" ? "Diff" : "说明";
        const requestOn = readVscodeSetting("pi-bridge.proposal.requestOnDecision", true) === true;
        const requestLabel = requestOn ? "决策后不自动发请求" : "决策后立即发请求";
        md.appendMarkdown(
            `[当前：${cur} · 点此切到${next}](command:pi-bridge.proposalToggleView)` +
                ` | [${requestLabel}](command:pi-bridge.proposalToggleRequest)` +
                ` | [插入上下文](command:pi-bridge.proposalInjectContext)\n\n`,
        );

        if (this.invalid) {
            md.appendMarkdown(`$(error) ${this.invalid}\n\n`);
        }
        if (this.view === "note") {
            if (p.mode === "create") {
                md.appendMarkdown(`新建文件 \`${p.file}\`\n\n`);
            } else {
                const lineLabel = p.startLine === p.endLine ? `${p.startLine}` : `${p.startLine}-${p.endLine}`;
                md.appendMarkdown(`\`${p.file}:${lineLabel}\`\n\n`);
            }
            // 说明本身是标准 Markdown，不要再包一层 **（否则多段/标题/列表会出现多余星号，且整段无法正确渲染）
            md.appendMarkdown(p.explanation || "(没有说明)");
        } else {
            const diff = buildDiff(p.oldText, p.newText);
            const diffLines = [
                ...diff.removed.map((l) => `- ${l}`),
                ...diff.added.map((l) => `+ ${l}`),
            ];
            if (diffLines.length) {
                md.appendCodeblock(diffLines.join("\n"), "diff");
            } else {
                md.appendMarkdown("（无文本变化）");
            }
        }
        // 底部统一留一行空白，避免横向滚动条遮挡最后几行（不区分说明/Diff 视图）
        md.appendMarkdown("\n\n&nbsp;");
        return md;
    }

    private revalidate(doc: vscode.TextDocument): void {
        const p = this.current;
        if (!p || this.applying || p.mode === "create") return;
        const ok = hashText(doc.getText()) === p.baseHash;
        const next = ok ? undefined : "文件内容已变化，此提案已失效（请让 AI 重新提交）";
        if (next === this.invalid) return;
        this.invalid = next;
        this.refreshThread();
    }
}
