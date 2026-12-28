/**
 * notify - AI 完成一轮工作时的提醒(可配置: off / vscode / system)
 *
 * [为什么系统通知要自己 spawn 命令]
 *   VS Code 扩展 API 只有 showInformationMessage(VS Code 内部通知),
 *   没有"发 OS 通知"的公开接口。
 *   → 系统级通知走各平台自带命令:
 *       Linux   notify-send (libnotify → org.freedesktop.Notifications; KDE/GNOME 通用)
 *       macOS   osascript display notification
 *       Windows 没有靠谱的开箱命令 → 回落 VS Code 通知
 */
import { spawn } from "node:child_process";
import { createVSLogger } from "../logger.js";

const log = createVSLogger("pi/notify");

export type NotifyChannel = "off" | "vscode" | "system";

/** 外部配置值 → 合法通道(非法一律 off) */
export function normalizeNotifyChannel(v: unknown): NotifyChannel {
    return v === "off" || v === "vscode" || v === "system" ? v : "off";
}

/** 各平台的系统通知命令(null = 不支持 → 调用方回落 VS Code 通知) */
export function systemNotifyCommand(
    platform: NodeJS.Platform,
    title: string,
    body: string,
): { cmd: string; args: string[] } | null {
    if (platform === "linux") {
        return {
            cmd: "notify-send",
            args: ["-a", "pi-bridge-vs", "-u", "normal", "-t", "5000", title, body],
        };
    }
    if (platform === "darwin") {
        const q = (s: string): string => JSON.stringify(s);
        return {
            cmd: "osascript",
            args: ["-e", `display notification ${q(body)} with title ${q(title)}`],
        };
    }
    return null;
}

const INTERACTION_METHOD_LABEL: Record<string, string> = {
    select: "选择",
    confirm: "确认",
    input: "输入",
    editor: "编辑",
};

/** 交互请求 → 通知标题/正文（正文带上交互 title，有 message 时附带） */
export function interactionNotice(
    method: string,
    title: string,
    message?: string,
): { title: string; body: string } {
    const kind = INTERACTION_METHOD_LABEL[method] ?? method;
    const main = (title || "").trim() || "(无标题)";
    const extra = (message || "").trim();
    return {
        title: `pi 请求交互（${kind}）`,
        body: extra && extra !== main ? `${main} · ${extra}` : main,
    };
}

export interface NotifyDeps {
    showVscode: (title: string, body: string) => void;
    platform?: NodeJS.Platform;
    spawnFn?: typeof spawn;
}

/** 按配置发提醒(off = 不发; system 不可用/失败 → 回落 VS Code 通知) */
export function notifyAgentDone(
    channelRaw: unknown,
    title: string,
    body: string,
    deps: NotifyDeps,
): void {
    const ch = normalizeNotifyChannel(channelRaw);
    if (ch === "off") return;
    if (ch === "vscode") {
        deps.showVscode(title, body);
        return;
    }
    const spec = systemNotifyCommand(deps.platform ?? process.platform, title, body);
    if (!spec) {
        deps.showVscode(title, body);
        return;
    }
    try {
        const proc = (deps.spawnFn ?? spawn)(spec.cmd, spec.args, {
            stdio: "ignore",
            detached: true,
        });
        proc.once?.("error", (err: Error) => {
            log.warn(`系统通知失败(${spec.cmd}): ${err.message} → 回落 VS Code 通知`);
            deps.showVscode(title, body);
        });
        proc.unref?.();
    } catch (err) {
        log.warn(`系统通知异常: ${String(err)} → 回落 VS Code 通知`);
        deps.showVscode(title, body);
    }
}
