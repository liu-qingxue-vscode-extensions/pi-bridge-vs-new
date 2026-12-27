/**
 * grep-search - 把 grep 工具的一次搜索映射到 VS Code「在文件中查找」
 *
 * 范围映射：
 *   · 搜索根 = path 相对 cwd（默认 cwd）
 *   · 目录：工作区内的目录前缀 + 递归通配 + glob（glob 无斜杠时按任意深度匹配）
 *   · 单文件：filesToInclude = 该文件
 *   · glob 以 ! 开头 → 放 filesToExclude
 *   · 多根工作区按 VS Code 自己的规则用 ./<folderName>/... 或绝对路径限定
 * 工作区外路径不映射（前端按钮也不会显示）。
 */
import * as vscode from "vscode";
import { statSync } from "node:fs";
import * as path from "node:path";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("grep-search");

export interface GrepFindInFilesRequest {
    pattern: string;
    path: string;
    glob: string;
    ignoreCase: boolean;
    literal: boolean;
    cwd: string;
}

export interface WorkspaceFolderInfo {
    root: string;
    name: string;
    multiRoot: boolean;
    folderNameUnique: boolean;
}

export interface FindInFilesCommandArgs {
    query: string;
    isRegex: boolean;
    isCaseSensitive: boolean;
    matchWholeWord: boolean;
    filesToInclude: string;
    filesToExclude: string;
    useExcludeSettingsAndIgnoreFiles: boolean;
    triggerSearch: boolean;
}

function escapeGlob(p: string): string {
    return p.replace(/([?*[\]])/g, "[$1]");
}

function toPosix(p: string): string {
    return p.replace(/\\/g, "/");
}

function trimLeadingDotSlash(p: string): string {
    return p.replace(/^(\.\/)+/, "");
}

function scopeBase(absTarget: string, folder: WorkspaceFolderInfo): string {
    const rel = toPosix(path.relative(folder.root, absTarget));
    if (folder.multiRoot) {
        if (folder.folderNameUnique) {
            const base = escapeGlob(folder.name);
            return rel && rel !== "." ? `./${base}/${escapeGlob(rel)}` : `./${base}`;
        }
        // 多根同名文件夹：VS Code 自己也退化为绝对路径
        return escapeGlob(toPosix(absTarget));
    }
    return rel && rel !== "." ? `./${escapeGlob(rel)}` : "";
}

function combineDirGlob(base: string, glob: string): string {
    const g = trimLeadingDotSlash(glob.trim());
    if (!g) return base ? `${base}/**` : "";
    if (g.includes("/")) return base ? `${base}/${g}` : g;
    return base ? `${base}/**/${g}` : `**/${g}`;
}

/** 纯函数：由 grep 参数 + 目标位置/工作区信息生成 findInFiles 命令参数 */
export function buildGrepFindInFilesArgs(
    req: GrepFindInFilesRequest,
    absTarget: string,
    isFile: boolean,
    folder: WorkspaceFolderInfo,
): FindInFilesCommandArgs {
    const base = scopeBase(absTarget, folder);
    let filesToInclude = "";
    let filesToExclude = "";

    if (isFile) {
        filesToInclude = base;
    } else {
        const rawGlob = req.glob.trim();
        if (rawGlob.startsWith("!")) {
            filesToInclude = base ? `${base}/**` : "";
            filesToExclude = combineDirGlob(base, rawGlob.slice(1));
        } else {
            filesToInclude = combineDirGlob(base, rawGlob);
        }
    }

    return {
        query: req.pattern,
        isRegex: req.literal !== true,
        // VS Code 的 isCaseSensitive=true 才是区分大小写；「查找」按钮固定不区分，范围更宽
        isCaseSensitive: false,
        matchWholeWord: false,
        filesToInclude,
        filesToExclude,
        useExcludeSettingsAndIgnoreFiles: true,
        triggerSearch: true,
    };
}

/** 执行「在文件中查找」；目标不在工作区内时静默忽略（按钮本应已隐藏） */
export async function runGrepFindInFiles(req: GrepFindInFilesRequest): Promise<void> {
    try {
        const cwd = req.cwd && req.cwd.trim() ? req.cwd : process.cwd();
        const searchAbs = path.resolve(cwd, req.path && req.path.trim() ? req.path : ".");
        const targetUri = vscode.Uri.file(searchAbs);
        const folder = vscode.workspace.getWorkspaceFolder(targetUri);
        if (!folder) {
            log.warn(`grep 搜索目标不在工作区内，忽略 Ctrl+Shift+F：${searchAbs}`);
            return;
        }
        let isFile = false;
        try {
            isFile = statSync(searchAbs).isFile();
        } catch {
            // 目标已不存在时按目录范围处理（交给搜索面板自己处理）
        }
        const folders = vscode.workspace.workspaceFolders ?? [];
        const multiRoot = folders.length > 1;
        const folderNameUnique = folders.filter((f) => f.name === folder.name).length <= 1;
        const commandArgs = buildGrepFindInFilesArgs(req, searchAbs, isFile, {
            root: folder.uri.fsPath,
            name: folder.name,
            multiRoot,
            folderNameUnique,
        });
        await vscode.commands.executeCommand("workbench.action.findInFiles", commandArgs);
        log.info(`在文件中查找: query=${req.pattern} include=${commandArgs.filesToInclude || "(全部)"}`);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log.error(`在文件中查找失败: ${msg}`);
        void vscode.window.showWarningMessage(`在文件中查找失败: ${msg}`);
    }
}
