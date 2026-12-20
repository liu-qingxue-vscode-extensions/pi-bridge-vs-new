/**
 * session-remove - 删除一个会话文件(从 actions.ts 拆出)
 *   保护(当前会话不能删) → 二次确认 → trash/gio/unlink → 刷新列表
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
}

export function createSessionRemove(deps: SessionRemoveDeps): (sessionPath: string, name?: string) => Promise<void> {
    const { pi, list } = deps;

    /**
     * 删除一个会话文件(B21)
     *
     * [流程(照抄官方 TUI 见 B21 文档)]
     *   ① 保护:它是不是[当前会话]?→ 是就拒
     *   ② 保护:它存不存在
     *   ③ 二次确认(原生 modal )
     *   ④ 执行:trash → 回落 unlink
     *   ⑤ 刷新列表(后端直接扫 不等前端 ⟳)
     */
    return async (sessionPath: string, name?: string): Promise<void> => {
        const label = name ?? sessionPath.split("/").pop() ?? sessionPath;
        try {
            // ① 不能删当前会话
            //   (pi 还拿着它的句柄 删掉之后切回/重放会出怪事 )
            if (pi.isStarted()) {
                const st = (await pi.send({ type: "get_state" })) as {
                    data?: { sessionFile?: unknown };
                };
                const cur = st?.data?.sessionFile;
                if (typeof cur === "string" && cur && resolve(cur) === resolve(sessionPath)) {
                    void vscode.window.showWarningMessage(
                        "不能删除当前正在使用的会话(先切到别的会话再删 )",
                    );
                    return;
                }
            }

            // ② 存在性 + ③ 二次确认
            if (!existsSync(sessionPath)) {
                void vscode.window.showErrorMessage("找不到该会话文件(可能已经被删了)");
                await list();
                return;
            }
            const pick = await vscode.window.showWarningMessage(
                `确定删除会话「${label}」?`,
                {
                    modal: true,
                    detail: `${sessionPath}\n\n会先尝试移到回收站(trash / gio );如果都没有才会永久删除 ⚠`,
                },
                "删除",
            );
            if (pick !== "删除") {
                log.info("删除会话:用户取消");
                return;
            }

            // ④ 执行(trash 优先 → unlink 回落 )
            const result = await deleteSessionFile(sessionPath);
            if (!result.ok) {
                log.error(`删除会话失败: ${result.error}`);
                void vscode.window.showErrorMessage(`删除失败:${result.error}`);
                return;
            }
            log.info(`已删除会话(${result.method}):${sessionPath}`);
            void vscode.window.showInformationMessage(
                result.method === "unlink"
                    ? "会话已永久删除(系统没有可用的回收站命令 ⚠)"
                    : `会话已移到回收站 (${result.method})`,
            );

            // ⑤ 列表刷新(后端自己扫 )
            await list();
        } catch (err) {
            log.error(`删除会话异常: ${toErrorMessage(err)}`);
            void vscode.window.showErrorMessage(`删除失败:${toErrorMessage(err)}`);
        }
    };
}
