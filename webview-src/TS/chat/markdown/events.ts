/**
 * markdown/events.ts - 事件委托：mermaid 源码/渲染切换 + 代码复制按钮
 *
 * [为什么用事件委托?]
 *   代码块是 innerHTML 插进来的 而流式会反复重建尾部
 *   → 一个个 addEventListener 会泄漏 挂在 messagesEl 上统一接
 */
import { messagesEl } from "../dom.js";

/** 初始化(入口调一次 ) */
export function setupMarkdown(): void {
    messagesEl.addEventListener("click", (e) => {
        const target = e.target as HTMLElement | null;

        // mermaid 的「源码 ⇄ 渲染」切换(B29 P2 )
        //   默认只显示图 点一下展开源码
        const tog = target?.closest<HTMLElement>("[data-mermaid-toggle]");
        if (tog) {
            const block = tog.closest(".code-mermaid");
            if (block) {
                const showSrc = block.hasAttribute("data-show-src");
                if (showSrc) {
                    block.removeAttribute("data-show-src");
                    tog.textContent = "源码";
                } else {
                    block.setAttribute("data-show-src", "");
                    tog.textContent = "渲染";
                }
            }
            return;
        }

        const btn = target?.closest<HTMLElement>("[data-copy-code]");
        if (!btn) return;
        const code = btn.closest(".code-block")?.querySelector("code")?.textContent ?? "";
        const done = (label: string): void => {
            btn.textContent = label;
            setTimeout(() => {
                btn.textContent = "复制";
            }, 1200);
        };
        void navigator.clipboard.writeText(code).then(
            () => done("已复制"),
            () => done("失败"),
        );
    });
}
