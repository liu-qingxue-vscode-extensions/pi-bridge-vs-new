/**
 * input.ts - 输入区对外入口（交互绑定 + 重导出）
 *
 * [高度自适应]最小/最大[行数]可配 → 逐行爬高 → 超上限出滚动条
 * [发送按钮双重身份]空闲 = 发送(↑);工作中 = 转圈,点击 = 中断
 *   (转圈本身就表示"正在跑",点击它天然对应"中断" )
 *
 * 实现拆分：
 *   · input/height.ts    高度自适应 / 底部留白
 *   · input/styles.ts    styleVars 应用
 *   · input/gate.ts      prompt 锁
 *   · input/cwd.ts       工作目录显示
 *   · input/send.ts      发送 / 忙碌状态
 *   · input/clipboard.ts 正文复制补偿
 *   · input/rules.ts     纯规则（已转为单测）
 */
import { inputEl, inputBoxEl, sendBtn, messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { slashMenuConsume } from "./slash-menu.js";
import { post } from "../post.js";
import { autoGrow, autoGrowNow } from "./input/height.js";
import { sendInput } from "./input/send.js";
import { setupClipboardCopy } from "./input/clipboard.js";
import { shouldExitInputOnEscape } from "./input/rules.js";

export { syncPadding, autoGrow, autoGrowNow } from "./input/height.js";
export { applyStyleVars } from "./input/styles.js";
export { setPromptGate } from "./input/gate.js";
export { showCwd } from "./input/cwd.js";
export { setAgentState, setCompactionBusy } from "./input/send.js";

/** 绑定输入区交互(入口调用一次 ) */
export function setupInput(): void {
    // 点击输入框的空白内边距（非 textarea/按钮本身）也把焦点交给输入框
    inputBoxEl.addEventListener("mousedown", (e) => {
        if (e.target !== inputBoxEl) return;
        e.preventDefault();
        inputEl.focus();
    });

    // 点击发送按钮:工作中 → 中断;空闲 → 发送
    sendBtn.addEventListener("click", () => {
        if (sendBtn.classList.contains("busy")) {
            ui.userAborted = true; // 记住:这次是[我们主动中断]的(用于区分重连"成功"和"被中断")
            post({ kind: "abort" });
        } else {
            sendInput();
        }
    });

    inputEl.addEventListener("keydown", (e) => {
        // B27:先给斜杠补全一次机会
        //   (它开着时 ↑↓/Enter/Tab/Esc 都归它 )
        if (slashMenuConsume(e)) return;
        if (e.key === "Escape" && !e.isComposing) {
            const composing = e.isComposing;
            // 等所有 Esc 消费者（右键菜单/模型选择/命令弹层/交互提示等）先处理；
            // 没人消费（defaultPrevented=false）→ 退出输入框，把焦点交回聊天页
            queueMicrotask(() => {
                if (document.activeElement !== inputEl) return;
                if (shouldExitInputOnEscape(composing, e.defaultPrevented)) inputEl.blur();
            });
            return;
        }
        if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey) {
            e.preventDefault();
            sendInput();
        }
    });

    inputEl.addEventListener("input", autoGrow);

    window.addEventListener("resize", autoGrow);
    autoGrowNow();

    // ── 复制bug? ──
    // 在正文区按下鼠标 = 准备选中文字复制,先把输入框的焦点摘掉。
    // 不摘的话 activeElement 还是 textarea,Ctrl+C 复制的是它里面的内容(空的),
    // 正文选区被忽略 —— 表现就是"选了半天复制不出来,焦点还弹回输入框"。
    messagesEl.addEventListener("mousedown", () => {
        if (document.activeElement === inputEl) inputEl.blur();
    });

    setupClipboardCopy(inputEl);
}
