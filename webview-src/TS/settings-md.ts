/**
 * settings-md - 设置描述 Markdown 渲染（package.json 的 markdownDescription）
 *
 * 只用于本扩展自己的设置描述（可信来源）；渲染失败退回纯文本。
 */
import { Marked } from "marked";

const parser = new Marked();

function escapeHtml(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function renderSettingDesc(desc: string): string {
    if (!desc.trim()) return "";
    try {
        const out: unknown = parser.parse(desc, { async: false, gfm: true, breaks: true });
        return typeof out === "string" ? out : escapeHtml(desc);
    } catch {
        return escapeHtml(desc);
    }
}
