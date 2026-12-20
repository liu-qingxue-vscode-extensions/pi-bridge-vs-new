/**
 * session-transfer - 会话的导出 / 导入(从 actions.ts 拆出)
 *
 *   exportOne  导出为 jsonl(任意会话) / html(仅当前会话)
 *   importOne  导入外部 .jsonl(先校验是不是 pi 会话文件)
 */
import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import type { PiClient } from "../../pi/client.js";
import { sessionDirForCwd, validateSessionFile } from "../../pi/session-files.js";
import { createVSLogger } from "../../logger.js";
import { toErrorMessage } from "../../utils/fmt-err.js";

const log = createVSLogger("session-transfer");

export interface SessionTransferDeps {
    pi: PiClient;
    /** 列表刷新(导出/导入后) */
    list: () => Promise<void>;
}

export function createSessionTransfer(deps: SessionTransferDeps): {
    exportOne: (sessionPath: string, name?: string) => Promise<void>;
    importOne: () => Promise<void>;
} {
    const { pi, list } = deps;

    const currentFile = async (): Promise<string | undefined> => {
        if (!pi.isStarted()) return undefined;
        try {
            const st = (await pi.send({ type: "get_state" })) as {
                data?: { sessionFile?: unknown };
            };
            const file = st?.data?.sessionFile;
            return typeof file === "string" && file ? file : undefined;
        } catch (err) {
            log.debug(`取当前会话文件失败(忽略): ${toErrorMessage(err)}`);
            return undefined;
        }
    };

    /**
     * 导出会话(B21)
     *
     * [为什么是"格式选择 + 保存路径"两步?]
     *   · jsonl 与 html [不是平权的]:
     *       jsonl → 任意会话都能导 (纯文件复制 )
     *       html  → 只能导[当前会话](export_html 不接受 sessionPath )
     *   · 而这个差别[必须说清楚]→ 自绘菜单写不下
     *   → 用原生 QuickPick(能带描述文字 )而不是两个菜单项
     */
    const exportOne = async (sessionPath: string, name?: string): Promise<void> => {
        if (!existsSync(sessionPath)) {
            void vscode.window.showErrorMessage("找不到该会话文件");
            await list();
            return;
        }

        // 它是不是当前会话?(决定 html 那条路能不能走 )
        const cur = await currentFile();
        const isCurrent = !!cur && resolve(cur) === resolve(sessionPath);
        const base = (name ?? sessionPath.split("/").pop() ?? "session").replace(
            /[\\/:*?"<>|]/g,
            "_",
        );

        const pick = await vscode.window.showQuickPick(
            [
                {
                    label: "$(json) 导出为 JSONL",
                    detail: "原始记录,可以再导入回 pi(任意会话都可导 )",
                    fmt: "jsonl" as const,
                },
                {
                    label: "$(file-media) 导出为 HTML",
                    detail: isCurrent
                        ? "可读,可分享的单页(带当前主题 )"
                        : "只能导出[当前正在使用的会话]这一条现在不可用",
                    fmt: "html" as const,
                    disabled: !isCurrent,
                },
            ],
            { title: `导出会话「${base}」`, placeHolder: "选择格式" },
        );
        if (!pick) return;

        if (pick.fmt === "jsonl") {
            const target = await vscode.window.showSaveDialog({
                title: "导出会话(JSONL)",
                defaultUri: vscode.Uri.file(`${base}.jsonl`),
                filters: { "pi 会话": ["jsonl"] },
            });
            if (!target) return;
            await fs.promises.copyFile(sessionPath, target.fsPath);
            log.info(`导出会话(jsonl):${sessionPath} → ${target.fsPath}`);
            void vscode.window
                .showInformationMessage(`已导出到 ${target.fsPath}`, "打开所在目录")
                .then((p) => {
                    if (p) void vscode.commands.executeCommand("revealFileInOS", target);
                });
            return;
        }

        // html(只能用 pi 的命令 且只限当前会话 )
        //
        // 这里必须[自己再拦一次](不能只靠 QuickPick 的 disabled )
        //   实测:disabled 只影响视觉 用户[依然能点进去]
        //     → 于是弹了保存框 → 选完路径 → 导出的是[当前会话]而不是右键那条
        //       (用户看到的就是"流程走完了但文件没出现/不对")
        //   教训:UI 的禁用[永远不可信]真正的约束必须在逻辑层
        if (!isCurrent) {
            log.warn("导出 HTML 被拒:不是当前会话");
            void vscode.window.showWarningMessage(
                "HTML 只能导出[当前正在使用的会话]\n先切到它,再导出 ",
            );
            return;
        }
        const target = await vscode.window.showSaveDialog({
            title: "导出会话(HTML)",
            defaultUri: vscode.Uri.file(`${base}.html`),
            filters: { HTML: ["html"] },
        });
        if (!target) return;
        // pi 需要[懒启动]- export_html 得会话在跑才行
        const r = (await pi.send({
            type: "export_html",
            outputPath: target.fsPath,
        })) as { success?: boolean; error?: string };
        if (r?.success === false) {
            void vscode.window.showErrorMessage(`导出失败:${r.error ?? "未知错误"}`);
            return;
        }
        log.info(`导出会话(html):${target.fsPath}`);
        void vscode.window.showInformationMessage(`已导出到 ${target.fsPath}`);
    };

    /**
     * 导入会话(B21)
     *
     * [pi 完全没这个接口](实测:无 import_session )→ 只能自己做
     *
     * [为什么要校验?](用户:"不检验一下,不拦一下吗?")
     *   · 导入的是[外部文件]可能是别的东西(普通 jsonl / 日志 / 导出错的 )
     *   · 不拦的话,它会成为一个进不去又删不掉的[垃圾条目]
     *     (切过去会报 Session file is not a valid pi session )
     *   → 入库前先验明:它到底是不是 pi 的会话文件
     *
     * [放哪个目录?]
     *   当前 cwd 对应的会话目录 (理由见 format-frontend.ts 的注释 )
     */
    const importOne = async (): Promise<void> => {
        const picks = await vscode.window.showOpenDialog({
            title: "导入会话(选择一个 pi 会话 .jsonl)",
            canSelectMany: false,
            filters: { "pi 会话": ["jsonl"] },
        });
        if (!picks?.length) return;
        const src = picks[0].fsPath;

        // 入库前校验(不做的话会造出"垃圾会话")
        const check = await validateSessionFile(src);
        if (!check.ok) {
            log.warn(`导入被拒:${check.reason}`);
            void vscode.window.showErrorMessage(`这不是一个可用的 pi 会话文件:${check.reason}`);
            return;
        }

        // 目标:当前 cwd 的会话目录
        const dir = sessionDirForCwd(pi.getCwd());
        await fs.promises.mkdir(dir, { recursive: true });
        let target = path.join(dir, path.basename(src));
        // 同名不覆盖 (避免把已有会话干掉 )→ 加后缀
        if (existsSync(target)) {
            const short = `${Date.now().toString(36)}`;
            target = path.join(dir, path.basename(src).replace(/\.jsonl$/, `-${short}.jsonl`));
        }
        await fs.promises.copyFile(src, target);
        log.info(`导入会话:${src} → ${target}`);

        await list();
        void vscode.window.showInformationMessage(`已导入到当前工作目录的会话列表 `);
    };

    return { exportOne, importOne };
}
