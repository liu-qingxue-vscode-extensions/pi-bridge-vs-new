/**
 * command/icons - 自由按钮的图标处理(B32/B33, 从 main.ts 拆出)
 *
 *   materialize  把用户填的图片路径复制进 globalStorage/icons/(配置里只存 icons/xxx)
 *   remove       删掉上一张(只动 icons/ 托管的, 用户原始文件绝不碰)
 *   forWeb       推给前端前: webview URI + data URI 兜底(B32 的 401 问题)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createVSLogger } from "../../logger.js";
import { toErrorMessage } from "../../utils/fmt-err.js";
import { isImageIcon, isManagedIcon } from "./store.js";

const log = createVSLogger("command/icons");

/** data URI 兜底的大小上限(防用户塞大图) */
const MAX_ICON_BYTES = 128 * 1024;

export interface WebIcon {
    icon?: string;
    iconData?: string;
}

export interface CommandIcons {
    materialize(icon?: string, oldIcon?: string): string | undefined;
    remove(icon?: string, keep?: string): void;
    forWeb(icon?: string): WebIcon;
}

export interface CommandIconsDeps {
    /** context.globalStorageUri.fsPath */
    storageDir: string;
    /** 磁盘绝对路径 → webview 可加载 URI(视图未就绪时返回 "") */
    toWebviewUri: (absPath: string) => string;
}

function iconMime(p: string): string {
    const m: Record<string, string> = {
        svg: "image/svg+xml",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp",
        bmp: "image/bmp",
        ico: "image/x-icon",
    };
    return m[(p.split(".").pop() ?? "").toLowerCase()] ?? "application/octet-stream";
}

export function createCommandIcons(deps: CommandIconsDeps): CommandIcons {
    const remove = (icon?: string, keep?: string): void => {
        if (!icon || !isManagedIcon(icon)) return;
        const name = icon.trim();
        if (name === keep) return;
        try {
            const abs = path.join(deps.storageDir, name);
            if (fs.existsSync(abs)) {
                fs.unlinkSync(abs);
                log.debug(`已清理旧图标: ${name}`);
            }
        } catch (err) {
            log.warn(`清理旧图标失败: ${toErrorMessage(err)}`);
        }
    };

    const materialize = (icon?: string, oldIcon?: string): string | undefined => {
        if (!icon) return undefined;
        const v = icon.trim();
        if (!isImageIcon(v)) return v; // emoji / codicon 原样
        if (isManagedIcon(v)) return v; // 已经在标准位置
        try {
            const src = v.startsWith("~") ? path.join(os.homedir(), v.slice(1)) : v;
            if (!fs.existsSync(src)) {
                log.warn(`图标文件不存在, 原样保留: ${v}`);
                return v;
            }
            const ext = (path.extname(src) || ".png").toLowerCase();
            const name = `icons/${Date.now().toString(36)}${ext}`;
            const dst = path.join(deps.storageDir, name);
            fs.mkdirSync(path.dirname(dst), { recursive: true });
            fs.copyFileSync(src, dst);
            log.debug(`图标已收进标准位置: ${name}`);
            remove(oldIcon, name); // 换新图了 → 清掉上一张
            return name;
        } catch (err) {
            log.error(`图标复制失败: ${toErrorMessage(err)}`);
            return v;
        }
    };

    const forWeb = (icon?: string): WebIcon => {
        if (!icon || !isManagedIcon(icon)) return { icon }; // emoji / codicon 原样
        const abs = path.join(deps.storageDir, icon);
        const uri = deps.toWebviewUri(abs);
        let iconData: string | undefined;
        try {
            const size = fs.statSync(abs).size;
            if (size <= MAX_ICON_BYTES) {
                const b64 = fs.readFileSync(abs).toString("base64");
                iconData = `data:${iconMime(icon)};base64,${b64}`;
            } else {
                log.warn(`图标 ${size} 字节 > 上限 ${MAX_ICON_BYTES}  不做兜底: ${icon}`);
            }
        } catch (err) {
            log.warn(`图标读不出 无法兜底: ${icon} (${toErrorMessage(err)})`);
        }
        return { icon: uri || icon, iconData };
    };

    return { materialize, remove, forWeb };
}
