/**
 * input/gate.ts - B43:锁/解锁 prompt 口
 *
 * [为什么锁的是"发送"而不是整个输入框]用户还要能看 只是不能让它动手
 *   ⇒ 这里直接把输入区置灰 + 换提示文案(最直白 用户一眼知道为什么发不出去 )
 */
import { inputEl } from "../dom.js";
import { isPromptGateAllowed } from "./rules.js";
import type { BackMsg } from "../../back-type.js";

type PromptGate = BackMsg<"promptGate">["payload"];

export function setPromptGate(gate: PromptGate): void {
    const allowed = isPromptGateAllowed(gate);
    inputEl.disabled = !allowed;
    inputEl.classList.toggle("prompt-locked", !allowed);
    if (allowed) {
        if (inputEl.dataset.lockedPlaceholder) {
            inputEl.placeholder = inputEl.dataset.lockedPlaceholder;
            delete inputEl.dataset.lockedPlaceholder;
        }
    } else {
        // 记下原 placeholder 解锁后能还原
        if (!inputEl.dataset.lockedPlaceholder) {
            inputEl.dataset.lockedPlaceholder = inputEl.placeholder;
        }
        inputEl.placeholder = `pi 暂时不可用 ${gate.reason || "无法发消息"}`;
        inputEl.title = gate.reason ?? "";
    }
}
