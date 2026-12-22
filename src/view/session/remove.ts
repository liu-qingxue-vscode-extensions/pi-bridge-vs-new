/**
 * session-remove - 删除会话文件(从 actions.ts 拆出)
 *   存在性 → 二次确认 →（当前会话）先进入空会话 → trash/gio/unlink → 刷新列表
 */
import * as vscode from "vscode";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { PiClient } from "../../pi/client.js";
import { deleteSessionFile } from "../../pi/session-files.js";
import { createVSLogger } from "../../logger.js";
import { toErrorMessage } from "../../utils/fmt-err.js";

const log = createVSLogger("session-remove");

export interface SessionRemoveDeps {
    pi: PiClient;
    list: () => Promise<void>;
    /** 当前正在显示/使用的会话文件路径（用于判断“当前会话”） */
    getCurrentSession?: () => Promise<string | null>;
    /** 先进入空会话；返回 false 时不继续删除 */
    enterEmptySession?: () => Promise<boolean>;
}

export interface SessionRemoveActions {
    removeOne: (sessionPath: string, name?: string) => Promise<void>;
    removeMany: (paths: string[]) => Promise<void>;
}

export function createSessionRemove(deps: SessionRemoveDeps): SessionRemoveActions {
    const { pi, list } = deps;

    const currentSession = async (): Promise<string | null> => {
        if (deps.getCurrentSession) return deps.getCurrentSession();
        if (!pi.isStarted()) return null;
        try {
            const st = (await pi.send({ type: "get_state" })) as {
                data?: { sessionFile?: unknown };
            };
            const cur = st?.data?.sessionFile;
            return typeof cur === "string" && cur ? cur : null;
        } catch {
            return null;
        }
    };

    /**
     * 删除一个会话文件(B21)
     *
     * [流程]
     *   ① 存在性
     *   ② 二次确认(原生 modal)；当前会话话术为“是否删除当前会话，并且进入空会话？”
     *   ③ 当前会话：先进入空会话（新建会话流程），再删除旧文件
     *   ④ 执行:trash → 回落 unlink
     *   ⑤ 刷新列表(后端直接扫 不等前端 ⟳)
     */
    const removeOne = async (sessionPath: string, name?: string): Promise<void> => {
        const label = name ?? sessionPath.split("/").pop() ?? sessionPath;
        try {
            // ① 存在性
            if (!existsSync(sessionPath)) {
                void vscode.window.showErrorMessage("找不到该会话文件(可能已经被删了)");
                await list();
                return;
            }

            // ② 是否当前会话 → 当前会话要拆成两次确认
            const cur = await currentSession();
            const isCurrent = !!cur && resolve(cur) === resolve(sessionPath);
            if (isCurrent) {
                const first = await vscode.window.showWarningMessage(
                    "你打算删除当前正在使用的会话吗？",
                    {
                        modal: true,
                        detail: `当前会话「${label}」正在被对话使用。\n继续后还会再确认一次。`,
                    },
                    "继续",
                );
                if (first !== "继续") {
                    log.info("删除当前会话:第一次确认取消");
                    return;
                }
            }
            const pick = await vscode.window.showWarningMessage(
                isCurrent ? "是否删除当前会话，并且进入空会话？" : `确定删除会话「${label}」?`,
                {
                    modal: true,
                    detail: isCurrent
                        ? `${sessionPath}\n\n将先进入空会话，再把当前会话移到回收站(trash / gio );如果都没有才会永久删除 ⚠`
                        : `${sessionPath}\n\n会先尝试移到回收站(trash / gio );如果都没有才会永久删除 ⚠`,
                },
                "删除",
            );
            if (pick !== "删除") {
                log.info("删除会话:用户取消");
                return;
            }

            // 当前会话：按“先进入空会话，再删除旧文件”的顺序
            if (isCurrent) {
                const entered = await deps.enterEmptySession?.();
                if (!entered) {
                    log.warn("删除当前会话中止：进入空会话失败");
                    return;
                }
            }

            // ③ 执行(trash 优先 → unlink 回落 )
            const result = await deleteSessionFile(sessionPath);
            if (!result.ok) {
                log.error(`删除会话失败: ${result.error}`);
                void vscode.window.showErrorMessage(`删除失败:${result.error}`);
                return;
            }
            log.info(`已删除会话(${result.method}):${sessionPath}`);
            void vscode.window.showInformationMessage(
                isCurrent
                    ? "当前会话已删除，已进入空会话"
                    : result.method === "unlink"
                      ? "会话已永久删除(系统没有可用的回收站命令 ⚠)"
                      : `会话已移到回收站 (${result.method})`,
            );

            // ④ 列表刷新(后端自己扫 )
            await list();
        } catch (err) {
            log.error(`删除会话异常: ${toErrorMessage(err)}`);
            void vscode.window.showErrorMessage(`删除失败:${toErrorMessage(err)}`);
        }
    };

    /** 批量删除选中会话：一次确认、逐个移入回收站，最后刷新一次列表 */
    const removeMany = async (paths: string[]): Promise<void> => {
        try {
            const unique = [...new Set(paths.filter((p) => typeof p === "string" && p.length > 0))];
            if (unique.length === 0) return;

            const cur = await currentSession();
            const existing = unique.filter((p) => existsSync(p));
            if (existing.length === 0) {
                void vscode.window.showErrorMessage("选中的会话文件都不存在(可能已经被删了)");
                await list();
                return;
            }
            const hasCurrent = !!cur && existing.some((p) => resolve(p) === resolve(cur));
            const names = existing.map((p) => p.split("/").pop() ?? p);
            const preview = names.slice(0, 8).join("\n");
            const more = names.length > 8 ? `\n... 等共 ${names.length} 个` : "";
            if (hasCurrent) {
                const first = await vscode.window.showWarningMessage(
                    "你打算删除包含当前正在使用的会话的选中项吗？",
                    {
                        modal: true,
                        detail: "选中的会话里包含当前正在使用的会话。继续后还会再确认一次。",
                    },
                    "继续",
                );
                if (first !== "继续") {
                    log.info("批量删除会话:第一次确认取消");
                    return;
                }
            }
            const pick = await vscode.window.showWarningMessage(
                hasCurrent
                    ? `是否删除选中的 ${existing.length} 个会话（包含当前会话），并进入空会话？`
                    : `确定删除选中的 ${existing.length} 个会话?`,
                {
                    modal: true,
                    detail:
                        `${preview}${more}\n\n` +
                        (hasCurrent ? "将先进入空会话，..." : "") +
                        "会先尝试移到回收站(trash / gio );如果都没有才会永久删除 ⚠",
                },
                "删除",
            );
            if (pick !== "删除") {
                log.info("批量删除会话:用户取消");
                return;
            }

            // 包含当前会话：按“先进入空会话，再删除文件”的顺序
            if (hasCurrent) {
                const entered = await deps.enterEmptySession?.();
                if (!entered) {
                    log.warn("批量删除中止：进入空会话失败");
                    return;
                }
            }

            let ok = 0;
            const failed: string[] = [];
            for (const file of existing) {
                const result = await deleteSessionFile(file);
                if (result.ok) ok++;
                else failed.push(`${file.split("/").pop() ?? file}: ${result.error}`);
            }
            log.info(`批量删除会话:成功 ${ok} 个,失败 ${failed.length} 个`);
            if (failed.length > 0) {
                void vscode.window.showErrorMessage(
                    `已删除 ${ok} 个，${failed.length} 个失败: ${failed.slice(0, 3).join("；")}`,
                );
            } else {
                void vscode.window.showInformationMessage(`已删除 ${ok} 个会话`);
            }
            await list();
        } catch (err) {
            log.error(`批量删除会话异常: ${toErrorMessage(err)}`);
            void vscode.window.showErrorMessage(`批量删除失败:${toErrorMessage(err)}`);
        }
    };

    return { removeOne, removeMany };
}
