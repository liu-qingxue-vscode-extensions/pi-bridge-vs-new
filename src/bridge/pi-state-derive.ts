import type { PiStateBadge, PiStateFacts } from "../../pub-type/backend-chat-msg/pi-status.js";
import { badge, interactionMethodLabel } from "./pi-state-badge.js";

/** facts → 顶栏显示的状态文本项列表（永远恰好一项） */
export function derivePiStateBadges(facts: PiStateFacts): PiStateBadge[] {
    const p = facts.process;
    if (p.kind === "stopped") {
        return [badge("stopped", "未启动", "muted", "pi 未启动（等待用户操作后冷启动）")];
    }
    if (p.kind === "starting") {
        return [badge("starting", "启动中", "busy", "pi 正在启动…")];
    }
    if (p.kind === "exited") {
        return [
            badge(
                "exited",
                "已退出",
                "error",
                `pi 进程已退出（code=${p.code ?? "null"} signal=${p.signal ?? "null"}）`,
            ),
        ];
    }
    if (p.kind === "failed") {
        return [badge("failed", "启动失败", "error", `pi 启动失败：${p.error}`)];
    }

    const a = facts.activity;
    if (a.interaction) {
        const it = a.interaction;
        const title = `等待用户交互（${interactionMethodLabel(it.method)}）：${it.title || "(无标题)"}`;
        return [badge("interaction", "请求交互中", "warn", title)];
    }
    if (a.lastEvent) return [a.lastEvent];
    if (
        a.agent === "running" ||
        a.stream !== "idle" ||
        a.tools.length > 0 ||
        a.compaction === "compacting" ||
        a.retry.kind !== "idle"
    ) {
        return [badge("agent", "工作中", "busy", "pi 正在处理当前任务")];
    }
    return [badge("ready", "空闲", "ok", "pi 已就绪，空闲")];
}
