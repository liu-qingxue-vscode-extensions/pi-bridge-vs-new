/**
 * panel-list-nav - 面板列表键盘导航（上下键选择一个项目、Enter 触发点击效果）
 *
 * 初始不选中任何项；第一次按上/下键选中第 1 个可见项，之后上下移动；
 * Enter 默认触发该元素 click()，也可传 onEnter 自定义。
 */
import { nextNavIndex } from "./panel-list-nav-rules.js";

export interface PanelListNavOptions {
    /** 可导航项目选择器（结果会自动过滤不可见项） */
    selector: string;
    /** Enter 触发行为；不传则 el.click() */
    onEnter?: (el: HTMLElement) => void;
}

function isEditableFocus(): boolean {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement)) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function setupPanelListNav(container: HTMLElement, opts: PanelListNavOptions): void {
    let selected: HTMLElement | null = null;

    const visibleItems = (): HTMLElement[] =>
        Array.from(container.querySelectorAll<HTMLElement>(opts.selector)).filter(
            (el) =>
                el.getClientRects().length > 0 &&
                el.getAttribute("aria-disabled") !== "true" &&
                !(el instanceof HTMLButtonElement && el.disabled),
        );

    const select = (el: HTMLElement | null): void => {
        if (selected === el) return;
        selected?.classList.remove("kbd-selected");
        selected = el;
        if (!el) return;
        el.classList.add("kbd-selected");
        el.scrollIntoView({ block: "nearest" });
    };

    document.addEventListener("keydown", (e) => {
        if (e.defaultPrevented || e.isComposing) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (isEditableFocus()) return;
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;

        const list = visibleItems();
        if (!list.length) return;
        if (selected && (!selected.isConnected || !list.includes(selected))) selected = null;

        if (e.key === "Enter") {
            if (!selected || e.repeat) return;
            e.preventDefault();
            if (opts.onEnter) opts.onEnter(selected);
            else selected.click();
            return;
        }

        e.preventDefault();
        const cur = selected ? list.indexOf(selected) : null;
        const next = nextNavIndex(list.length, cur, e.key);
        if (next === null) return;
        select(list[next]);
    });
}
