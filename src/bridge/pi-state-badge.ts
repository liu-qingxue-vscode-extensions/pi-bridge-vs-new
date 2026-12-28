import type { PiStateBadge } from "../../pub-type/backend-chat-msg/pi-status.js";

export function badge(
    key: string,
    label: string,
    tone: PiStateBadge["tone"],
    title: string,
): PiStateBadge {
    return { key, label, tone, title };
}

const METHOD_LABEL: Record<string, string> = {
    select: "选择",
    confirm: "确认",
    input: "输入",
    editor: "编辑",
};

export function interactionMethodLabel(method: string): string {
    return METHOD_LABEL[method] ?? method;
}
