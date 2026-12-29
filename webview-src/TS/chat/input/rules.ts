/**
 * input/rules.ts - 输入区纯规则（来自之前迭代的注释/行为约定，可单测）
 */

/** 发送按钮状态：agent / 压缩任一忙碌 → 转圈 + 点击=中断 */
export function sendButtonState(agentBusy: boolean, compactionBusy: boolean): { busy: boolean; title: string } {
    const busy = agentBusy || compactionBusy;
    const title = busy
        ? compactionBusy && !agentBusy
            ? "点击中断压缩"
            : "点击中断"
        : "发送 (Enter)";
    return { busy, title };
}

/** 输入框 placeholder：基础发送提示 + 当前「编辑输入框」快捷键提示 */
export function buildInputPlaceholder(editInputKey: string): string {
    const base = "Enter 发送，Shift+Enter 换行";
    const key = editInputKey.trim();
    return key ? `${base}；焦点在 chat 时，${key} 键打开编辑器` : base;
}

/** 输入框 Esc：未被其他层消费（defaultPrevented=false）且非输入法组词 → 退出输入框，把焦点交回聊天页 */
export function shouldExitInputOnEscape(composing: boolean, consumed: boolean): boolean {
    return !composing && !consumed;
}

/** 滚动条判断：以实际 scrollHeight 为准（+1 容错子像素），不依赖 CSS max-height */
export function shouldShowOverflowScroll(scrollHeight: number, clientHeight: number): boolean {
    return scrollHeight > clientHeight + 1;
}

/** B43:锁 / 解锁 prompt 口：只有显式 allowed=false 才锁 */
export function isPromptGateAllowed(gate: { allowed?: boolean }): boolean {
    return gate.allowed !== false;
}

/** 解析 hoverExpand 列表：默认 tokenSummary；坏 JSON / 非数组回默认；只保留字符串项 */
export function parseHoverExpand(vars: Record<string, string>): string[] {
    const fallback = ["tokenSummary"];
    try {
        const parsed: unknown = JSON.parse(vars["--pi-hover-expand"] ?? '["tokenSummary"]');
        if (!Array.isArray(parsed)) return fallback;
        return parsed.filter((x): x is string => typeof x === "string");
    } catch {
        return fallback;
    }
}

/** 上下文占比告警阈值：缺省/非法/负数回 1；显式 0 合法 */
export function parseShareWarn(vars: Record<string, string>): number {
    const raw = Number(vars["--pi-token-summary-share-warn"]);
    return vars["--pi-token-summary-share-warn"] !== undefined && Number.isFinite(raw) && raw >= 0
        ? raw
        : 1;
}

/** 状态栏项目总数：正有限数保留，否则默认 4 */
export function parseStatusItemCount(vars: Record<string, string>): number {
    const raw = Number(vars["--pi-status-items"]);
    return Number.isFinite(raw) && raw > 0 ? raw : 4;
}

/** 解析 JSON 字符串数组：坏 JSON / 非数组回空数组，只保留字符串项 */
export function parseStringArray(raw: string | undefined, fallback: string[] = []): string[] {
    try {
        const parsed: unknown = JSON.parse(raw ?? "[]");
        if (!Array.isArray(parsed)) return fallback;
        return parsed.filter((x): x is string => typeof x === "string");
    } catch {
        return fallback;
    }
}
