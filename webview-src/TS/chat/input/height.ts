/**
 * input/height.ts - 输入框高度自适应与消息区底部留白
 */
import { inputEl, inputAreaEl, messagesEl } from "../dom.js";
import { computeInputHeight, cssNum, lineHeightOf } from "../format.js";

/**
 * 把消息区的底部留白同步为[输入区实际高度 + 动作区高度]
 *
 * [两个组成部分](少一个就会出问题 )
 *   ① 输入区高度:否则固定留白会在“滚到底”时露出一块多余空白
 *   ② 最后一条气泡的[动作区]高度(复制/克隆/分叉 )
 *      少这一部分 → 滚到底时动作区落在输入区后面被盖住
 *
 * [为什么用“最后一条气泡”的实测高度?]
 *   · 空动作区是 display:none → offsetHeight = 0 自动不预留
 *   · 用户改了字号/内边距 → 高度会变 实测比写常量更能自适应
 */
let lastReservePx = -1;
let growRaf = 0;
let lastInputHeight = -1;
let lastPadChild: Element | null = null;

/** 缓存：算出来跟上次一样就不写 style/CSS 变量（输入时不会白白让长消息列表重排） */
export function syncPadding(): void {
    const last = messagesEl.lastElementChild as HTMLElement | null;
    const actions = last?.querySelector<HTMLElement>(".bubble-actions");
    const actionsH = actions?.offsetHeight ?? 0;
    const reserve = inputAreaEl.offsetHeight + actionsH + 8;
    lastPadChild = last;
    if (reserve === lastReservePx) return;
    lastReservePx = reserve;
    messagesEl.style.paddingBottom = reserve + "px";
    // B32:同时写进 CSS 变量 让[输入区高度]有两个消费方
    //   ① #messages 的 padding-bottom(上面那行 )
    //   ② #cmd-rail 的 bottom(命令条到输入区上方截断 )
    //   两者必须一致 分开算迟早会忘掉一处
    document.documentElement.style.setProperty("--pi-input-reserve", reserve + "px");
}

/** 真正测量输入框高度(只在 rAF 或显式立即调用时执行) */
function applyAutoGrow(): void {
    const lineH = lineHeightOf(inputEl);
    const minH = cssNum("--pi-input-min-rows", 1) * lineH;
    const maxH = Math.max(cssNum("--pi-input-max-rows", 8) * lineH, minH);
    inputEl.style.height = "auto"; // 先重置才能量到真实高度
    const contentH = inputEl.scrollHeight;
    const nextH = computeInputHeight(contentH, minH, maxH);
    inputEl.style.height = nextH + "px";
    // 先隐藏滚动条再读实际可视高度：判断以真实 clientHeight 为准，
    // 避免任何 CSS max-height / 子像素取整把盒子截短却仍判定为"不需要滚动"。
    inputEl.style.overflowY = "hidden";
    inputEl.style.overflowY = inputEl.scrollHeight > inputEl.clientHeight + 1 ? "auto" : "hidden";

    const lastChild = messagesEl.lastElementChild;
    if (nextH !== lastInputHeight || lastChild !== lastPadChild) {
        lastInputHeight = nextH;
        syncPadding();
    }
}

/** 输入框高度自适应（输入时用 rAF 合并；同一行内打字不触发消息区重排） */
export function autoGrow(): void {
    if (growRaf) return;
    growRaf = requestAnimationFrame(() => {
        growRaf = 0;
        applyAutoGrow();
    });
}

/** 立即测量（初始化 / 配置变化 / 发送清空时用） */
export function autoGrowNow(): void {
    if (growRaf) {
        cancelAnimationFrame(growRaf);
        growRaf = 0;
    }
    applyAutoGrow();
}
