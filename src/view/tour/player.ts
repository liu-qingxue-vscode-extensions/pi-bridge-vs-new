/**
 * tour/player - 剧本播放器：真实文件 + Git 重定位 + 行高亮 + 评论线程 + 状态栏
 */
import * as path from "node:path";
import * as vscode from "vscode";
import { createVSLogger } from "../../logger.js";
import {
    findTour,
    listTours,
    refreshFrame,
    type FrameResolution,
    type Tour,
    type TourStep,
} from "../../bridge/tour/index.js";

const log = createVSLogger("view/tour");

interface Playing {
    tour: Tour;
    index: number;
    warnedNext: Set<number>;
}

export class TourPlayer implements vscode.Disposable {
    private readonly controller: vscode.CommentController;
    private readonly status: vscode.StatusBarItem;
    private readonly highlight: vscode.TextEditorDecorationType;
    private thread: vscode.CommentThread | undefined;
    private playing: Playing | undefined;

    constructor(
        private readonly root: string,
        private readonly agentDir?: string,
    ) {
        this.controller = vscode.comments.createCommentController("pi-bridge-tour", "剧本");
        this.controller.commentingRangeProvider = { provideCommentingRanges: () => [] };
        this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
        this.status.command = "pi-bridge.showTours";
        this.highlight = vscode.window.createTextEditorDecorationType({
            isWholeLine: true,
            backgroundColor: new vscode.ThemeColor("editor.findMatchHighlightBackground"),
        });
    }

    /** 命令面板 / 状态栏入口：选择剧本播放 */
    async pickAndPlay(): Promise<void> {
        const tours = listTours(this.root, this.agentDir);
        if (tours.length === 0) {
            void vscode.window.showInformationMessage("还没有剧本（先让 AI 生成一份讲解剧本）");
            return;
        }
        const items = tours.map((t) => ({
            label: t.title,
            description: `${t.steps.length} 帧${t.steps.some((s) => s.broken) ? " · 含失效帧" : ""}`,
            detail: `${new Date(t.updatedAt ?? t.createdAt).toLocaleString()} · ${t.id}`,
            tour: t,
        }));
        const picked = await vscode.window.showQuickPick(items, { placeHolder: "选择要播放的剧本" });
        if (!picked) return;
        await this.playTour(picked.tour, 0);
    }

    /** AI 播放请求（vs-tour-play 自定义条目） */
    async playFromEntry(payload: { tourId: string; step?: number }): Promise<{ ok: boolean; error?: string }> {
        const tour = findTour(this.root, payload.tourId, this.agentDir);
        if (!tour) return { ok: false, error: `找不到剧本 ${payload.tourId}` };
        const index = payload.step !== undefined ? Math.max(0, Math.min(tour.steps.length - 1, payload.step - 1)) : 0;
        await this.playTour(tour, index);
        return { ok: true };
    }

    /** 按 id 或标题播放（命令/测试入口） */
    async playByKey(key: string, stepOneBased?: number): Promise<{ ok: boolean; error?: string }> {
        const tour = findTour(this.root, key, this.agentDir);
        if (!tour) return { ok: false, error: `找不到剧本「${key}」` };
        const index =
            stepOneBased !== undefined
                ? Math.max(0, Math.min(tour.steps.length - 1, stepOneBased - 1))
                : 0;
        await this.playTour(tour, index);
        return { ok: true };
    }

    next(): void {
        const p = this.playing;
        if (!p) return;
        if (p.index >= p.tour.steps.length - 1) {
            this.stop();
            return;
        }
        p.index += 1;
        void this.render(1);
    }

    prev(): void {
        const p = this.playing;
        if (!p) return;
        if (p.index <= 0) return;
        p.index -= 1;
        void this.render(-1);
    }

    /** 删除当前正在播放的剧本时停掉播放器 */
    stopIfTour(tourId: string): void {
        if (this.playing?.tour.id === tourId) this.stop();
    }

    currentTourId(): string | undefined {
        return this.playing?.tour.id;
    }

    stop(): void {
        this.thread?.dispose();
        this.thread = undefined;
        this.playing = undefined;
        this.status.hide();
        this.clearDecorations();
    }

    private clearDecorations(): void {
        for (const editor of vscode.window.visibleTextEditors) {
            editor.setDecorations(this.highlight, []);
        }
    }

    private async playTour(tour: Tour, index: number): Promise<void> {
        this.playing = { tour, index, warnedNext: new Set() };
        await this.render(1);
    }

    private frameLabel(tour: Tour, index: number): string {
        return `${tour.title} · 第 ${index + 1}/${tour.steps.length} 帧`;
    }

    private async render(direction: 1 | -1): Promise<void> {
        const p = this.playing;
        if (!p) return;
        const tourId = p.tour.id;

        // 从当前位置按方向找第一个仍然有效的帧；坏帧跳过并提示
        const skipped: { index: number; reason?: string }[] = [];
        let found: { frame: TourStep; resolution: FrameResolution; index: number } | undefined;
        let idx = p.index;
        while (idx >= 0 && idx < p.tour.steps.length) {
            let r;
            try {
                r = refreshFrame(this.root, tourId, idx + 1, this.agentDir);
            } catch (err) {
                log.warn(`校验第 ${idx + 1} 帧失败: ${String(err)}`);
                skipped.push({ index: idx + 1, reason: String(err) });
                idx += direction;
                continue;
            }
            p.tour = r.tour;
            if (r.resolution.ok) {
                found = { frame: r.frame, resolution: r.resolution, index: idx };
                break;
            }
            skipped.push({ index: idx + 1, reason: r.resolution.reason });
            idx += direction;
        }

        if (!found) {
            if (skipped.length > 0) {
                const detail = skipped.map((s) => `第 ${s.index} 帧（${s.reason ?? "失效"}）`).join("；");
                void vscode.window.showWarningMessage(`剧本「${p.tour.title}」没有可播放的帧：${detail}`);
            }
            this.stop();
            return;
        }
        p.index = found.index;
        if (skipped.length > 0) {
            const detail = skipped.map((s) => `第 ${s.index} 帧（${s.reason ?? "失效"}）`).join("；");
            void vscode.window.showWarningMessage(`已跳过失效帧：${detail}`);
        }

        const { frame, index } = found;
        const startLine = frame.line;
        const endLine = frame.endLine ?? frame.line;
        const uri = vscode.Uri.file(path.resolve(this.root, frame.file));

        await this.ensureCommentBodyUncapped();

        this.thread?.dispose();
        this.thread = undefined;
        try {
            const selection = new vscode.Range(startLine - 1, 0, endLine - 1, 0);
            const editor = await vscode.window.showTextDocument(uri, {
                selection,
                preview: false,
            });
            this.clearDecorations();
            editor.setDecorations(this.highlight, [
                new vscode.Range(startLine - 1, 0, endLine - 1, Number.MAX_SAFE_INTEGER),
            ]);
            editor.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        } catch (err) {
            log.warn(`打开真实文件 ${frame.file} 失败: ${String(err)}`);
            void vscode.window.showWarningMessage(`无法打开剧本帧 ${frame.file}: ${String(err)}`);
            return this.stop();
        }

        try {
            const range = new vscode.Range(endLine - 1, 0, endLine - 1, 0);
            const thread = this.controller.createCommentThread(uri, range, []);
            thread.canReply = false;
            thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
            thread.label = `${this.frameLabel(p.tour, index)}${found.resolution.relocated ? " · 已重定位" : ""}`;
            // 翻页/退出按钮放评论线程标题栏，不放进会被 20em max-height 内滚的正文
            const first = index === 0;
            const last = index >= p.tour.steps.length - 1;
            thread.contextValue = first && last
                ? "pi-bridge-tour-single"
                : first
                    ? "pi-bridge-tour-first"
                    : last
                        ? "pi-bridge-tour-last"
                        : "pi-bridge-tour-mid";
            thread.comments = [
                {
                    author: { name: "" },
                    mode: vscode.CommentMode.Preview,
                    body: this.buildBody(frame),
                },
            ];
            this.thread = thread;
        } catch (err) {
            log.warn(`创建剧本评论线程失败: ${String(err)}`);
            void vscode.window.showInformationMessage(frame.note?.trim() || `第 ${index + 1} 帧`);
        }

        this.status.text = `$(book) ${p.tour.title} ${index + 1}/${p.tour.steps.length}`;
        this.status.tooltip = `锚点提交 ${frame.commit.slice(0, 7)} · 点击打开剧本面板`;
        this.status.show();

        // 提前探测下一帧；失效时提示，真正翻页时会跳过
        await this.precheckNext(p, index + 1);
    }

    /**
     * VS Code 默认给评论正文加 max-height: 20em 内滚（不截断正文，但滚不出来）。
     * 官方开关 comments.maxHeight=false 会取消这个限高，让长讲解随编辑器正常滚动。
     * 播放剧本时自动写入用户设置，用户不需要自己找配置；工作区显式覆盖 true 时只告警，不改项目文件。
     */
    private async ensureCommentBodyUncapped(): Promise<void> {
        const cfg = vscode.workspace.getConfiguration("comments");
        if (cfg.get<boolean>("maxHeight") === false) return;
        try {
            await cfg.update("maxHeight", false, vscode.ConfigurationTarget.Global);
            if (cfg.get<boolean>("maxHeight") !== false) {
                log.warn("comments.maxHeight 被工作区设置覆盖，无法自动关闭评论正文 20em 限高");
            }
        } catch (err) {
            log.warn(`自动设置 comments.maxHeight=false 失败: ${String(err)}`);
            void vscode.window.showWarningMessage(
                `无法自动关闭评论正文高度限制（comments.maxHeight）：${String(err)}`,
            );
        }
    }

    private async precheckNext(p: Playing, nextIndex: number): Promise<void> {
        if (nextIndex >= p.tour.steps.length) return;
        if (p.warnedNext.has(nextIndex)) return;
        try {
            const r = refreshFrame(this.root, p.tour.id, nextIndex + 1, this.agentDir);
            p.tour = r.tour;
            if (!r.resolution.ok) {
                p.warnedNext.add(nextIndex);
                void vscode.window.showWarningMessage(
                    `下一帧（第 ${nextIndex + 1} 帧）已失效：${r.resolution.reason ?? "代码已变更"}（播放时会跳过）`,
                );
            }
        } catch (err) {
            log.warn(`预检下一帧失败: ${String(err)}`);
        }
    }

    private buildBody(frame: TourStep): vscode.MarkdownString {
        const md = new vscode.MarkdownString();
        md.appendMarkdown(frame.note?.trim() ? frame.note : "（这一帧没有讲解文字）");
        return md;
    }

    dispose(): void {
        this.stop();
        this.status.dispose();
        this.highlight.dispose();
        this.controller.dispose();
    }
}
