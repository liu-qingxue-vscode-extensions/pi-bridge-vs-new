/**
 * translate-gate - 工具执行完成后、把结果交回模型前的「等思考翻译」交互闸门
 *
 * 约定：
 *   · in-pi 扩展在 tool_result 时调用 ctx.ui.confirm，标题使用固定标识
 *   · 宿主收到该 confirm 时读取开关：关闭则立即自动确认放行；开启则交给交互面板等待用户点击
 *   · 工具已经执行完毕，本闸门不拦截/不影响工具本身；只决定何时把结果送回模型
 *   · 用户点确定 → 继续请求模型；点取消/关面板 → abort 停止本轮流程
 */
export const WAIT_TRANSLATE_GATE_CONFIG = "pi-bridge.translate.waitBeforeTool";
export const WAIT_TRANSLATE_GATE_TITLE = "等待思考翻译";

export function isWaitTranslateGateTitle(title: string): boolean {
    return title === WAIT_TRANSLATE_GATE_TITLE;
}

/** 只有开关开启且思考翻译正在进行中才需要卡住工具结果；翻译已完成/无翻译则直接通过 */
export function shouldHoldToolResultForTranslation(enabled: boolean, translationBusy: boolean): boolean {
    return enabled && translationBusy;
}

export function buildWaitTranslateGateMessage(toolName: string): string {
    return `工具「${toolName}」已执行完成，等待思考翻译后再把结果送回模型：点「确定」继续；点「取消」停止本轮流程。`;
}

/**
 * 从一条 assistant 消息 content 里找出「思考之后出现的工具调用」id。
 * 只有消息里出现过 thinking 且后面有 toolCall 才返回；否则返回空数组。
 */
export function gatedToolCallIds(content: unknown): string[] {
    if (!Array.isArray(content)) return [];
    let sawThinking = false;
    const out: string[] = [];
    for (const item of content) {
        if (!item || typeof item !== "object" || !("type" in item)) continue;
        if (item.type === "thinking") {
            sawThinking = true;
            continue;
        }
        if (sawThinking && item.type === "toolCall" && "id" in item && typeof item.id === "string" && item.id) {
            out.push(item.id);
        }
    }
    return out;
}
