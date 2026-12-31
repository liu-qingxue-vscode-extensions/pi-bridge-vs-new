/**
 * draft-repo-service - 草稿仓库的 VS Code 侧创建流程
 *
 * 触发：
 *   · 打开/创建会话时自动检测；不存在且未被拒绝过 → 询问创建
 *   · 主动创建走 pi 侧斜杠命令 create-draft-repo
 * 拒绝记录存在 globalState（按工作区路径），不创建任何工作区文件。
 */
import * as path from "node:path";
import * as vscode from "vscode";
import { createDraftRepo, draftRepoExists, isGitRepository } from "../bridge/draft/repo.js";
import { createVSLogger } from "../logger.js";

const log = createVSLogger("draft-repo-service");
const DENIED_KEY = "pi-bridge.draftRepo.deniedWorkspaces";

export interface DraftRepoServiceDeps {
    context: vscode.ExtensionContext;
    /** 当前工作区根目录；没有打开工作区返回 null */
    workspaceRoot: () => string | null;
}

export class DraftRepoService {
    private readonly running = new Map<string, Promise<void>>();

    constructor(private readonly deps: DraftRepoServiceDeps) {}

    /** 会话打开/创建时调用：检测并必要时询问创建 */
    ensureForSessionOpen(): Promise<void> {
        const rootRaw = this.deps.workspaceRoot();
        if (!rootRaw) return Promise.resolve();
        const root = path.resolve(rootRaw);
        const existing = this.running.get(root);
        if (existing) return existing;
        const task = this.run(root).finally(() => {
            this.running.delete(root);
        });
        this.running.set(root, task);
        return task;
    }

    private deniedSet(): Set<string> {
        const raw = this.deps.context.globalState.get<unknown>(DENIED_KEY);
        const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
        return new Set(list.map((x) => path.resolve(x)));
    }

    private async setDenied(root: string, denied: boolean): Promise<void> {
        const set = this.deniedSet();
        if (denied) set.add(root);
        else set.delete(root);
        await this.deps.context.globalState.update(DENIED_KEY, [...set]);
    }

    private async run(root: string): Promise<void> {
        if (!(await isGitRepository(root))) return; // 非仓库路径：不询问、不创建
        if (draftRepoExists(root)) {
            if (this.deniedSet().has(root)) await this.setDenied(root, false);
            return;
        }
        if (this.deniedSet().has(root)) return;

        const pick = await vscode.window.showInformationMessage(
            "是否为当前工作区创建草稿仓库？",
            {
                modal: true,
                detail:
                    "草稿仓库用于记录每次工具调用后的工作区快照，存放在工作区 .pi/pi-bridge-vs/drafts/ 下。\n" +
                    "它是独立仓库，不复制主仓库历史；不需要时可手动删除。",
            },
            "创建",
            "不创建",
        );
        if (pick !== "创建") {
            await this.setDenied(root, true);
            log.info(`用户暂不创建草稿仓库: ${root}`);
            return;
        }

        if (draftRepoExists(root)) return; // 期间别的流程已创建
        try {
            const result = await createDraftRepo(root);
            await this.setDenied(root, false);
            log.info(
                `草稿仓库${result.created ? "已创建" : "已存在"}: ${root} (mainHead=${result.meta.mainHead ?? "none"})`,
            );
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            log.error(`创建草稿仓库失败: ${msg}`);
            void vscode.window.showErrorMessage(`创建草稿仓库失败: ${msg}`);
        }
    }
}
