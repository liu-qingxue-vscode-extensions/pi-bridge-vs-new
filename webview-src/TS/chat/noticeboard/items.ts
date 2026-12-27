/**
 * noticeboard/items.ts - 单条通知的 DOM（图标 + 时间 + 文本 + 复制 + 关闭）
 */
import { post } from "../../post.js";
import type { UiNotice } from "../../../../pub-type/backend-chat-msg/index.js";

const NOTICE_ICON: Record<string, string> = {
    info: "ⓘ",
    success: "",
    warn: "⚠",
    error: "✖",
};

/** 时间戳:HH:MM:SS(列表里空间小,只给到秒 ) */
export function formatTime(ts?: number): string {
    if (!ts) return "";
    const d = new Date(ts);
    const p = (x: number): string => String(x).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 建一条通知 DOM(图标 + 文本 + ⧉ 复制 + ✕ 关闭) */
export function createNoticeItem(n: UiNotice): HTMLElement {
    const el = document.createElement("div");
    el.className = "notice-item";
    el.dataset.level = n.level;
    el.dataset.id = String(n.id);

    const icon = document.createElement("span");
    icon.className = "ni-icon";
    icon.textContent = NOTICE_ICON[n.level] ?? "ⓘ";

    // 时间戳(时分秒)- 知道“这件事什么时候发生的”
    const time = document.createElement("span");
    time.className = "ni-time";
    time.textContent = formatTime(n.time);
    time.title = new Date(n.time).toLocaleString();

    const text = document.createElement("span");
    text.className = "ni-text";
    text.textContent = n.text;
    // 点击本体 → [留接口](用户要求:暂不绑行为 )
    text.addEventListener("click", () => {
        /* TODO: 将来的通知点击动作(如跳到出错工具 / 打开设置页)*/
    });

    const copyBtn = document.createElement("button");
    copyBtn.className = "ni-btn";
    copyBtn.textContent = "⧉";
    copyBtn.title = "复制";
    copyBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        // webview 里 navigator.clipboard 是可用的(实测 )
        void navigator.clipboard.writeText(n.text);
    });

    const closeBtn = document.createElement("button");
    closeBtn.className = "ni-btn";
    closeBtn.textContent = "✕";
    closeBtn.title = "关闭";
    closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        // 发给插件端(唯一一条 前端 → 插件 的通知指令 )
        post({ kind: "noticeRemove", id: n.id });
    });

    el.append(icon, time, text, copyBtn, closeBtn);
    return el;
}
