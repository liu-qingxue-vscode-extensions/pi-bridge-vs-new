/**
 * cmdrail/rules.ts - 自由按钮容器的纯规则（来自之前迭代的注释约定，可单测）
 */
import type { CmdItem } from "../../../../pub-type/backend-chat-msg/index.js";

/** codicon 名长这样:add / gear / star 纯小写字母数字减号 */
export function isCodicon(s: string): boolean {
    return /^[a-z][a-z0-9-]*$/.test(s);
}

/**
 * 这个 icon 是不是[图片源](B32 图标 )
 * 主机推过来之前已经把 `icons/xxx` 转成了 webview URI；前端只认能当 src 的地址。
 */
export function isImageSrc(icon: string): boolean {
    return /^(vscode-webview:|https?:|data:image\/)/.test(icon);
}

/**
 * 按钮显示名(B32 ③)
 * 没填名字就退回命令（不带斜杠）；这样“名字”不必填，还能一眼看出是哪个命令。
 */
export function displayName(item: Pick<CmdItem, "label" | "command">): string {
    if (item.label.trim()) return item.label.trim();
    if (item.command) return item.command;
    return "(未命名)";
}

/**
 * 决定图标走哪条路：
 *   · iconData 存在 → 直接用 data URI（B34 用户要求不再先试主路径）
 *   · 否则 icon 是图片源 → 用主路径
 *   · emoji / codicon / 无图 → 返回空串交给后续分支
 */
export function iconSource(item: Pick<CmdItem, "icon" | "iconData">): string {
    const icon = item.icon?.trim() ?? "";
    const primary = icon && isImageSrc(icon) ? icon : "";
    return item.iconData ? item.iconData : primary;
}

/**
 * 文字兜底规则（B33 用户明确要求）：
 *   · 第一个字符是中文 → 只渲染这一个字（“目录” → “目”）
 *   · 否则（英文/数字/符号开头）→ 全量渲染，长名字按长度缩字号（3+ sm，5+ tiny）
 */
export function textFallback(name: string): { text: string; size: "sm" | "tiny" | null } {
    const first = [...name][0] ?? "?";
    // 汉字范围:基本区 + 扩展A + 兼容表意
    const isCJK = /[\u3400-\u9fff\uf900-\ufaff]/.test(first);
    if (isCJK) return { text: first, size: null };
    const len = [...name].length;
    const size = len >= 5 ? "tiny" : len >= 3 ? "sm" : null;
    return { text: name, size };
}

export interface RectLike {
    left: number;
    right: number;
    top: number;
    height: number;
}

export interface SizeLike {
    width: number;
    height: number;
}

/**
 * 横向弹层定位（B33 用户要求）：
 *   · 水平从竖条右边缘开始（不覆盖、不越界画左线）
 *   · 右侧放不下 → 翻到左边并把圆角方向 flip
 *   · 垂直居中，夹在视口内（上下各留 4px）
 */
export function computePopoverPlacement(
    anchor: RectLike,
    box: SizeLike,
    viewportWidth: number,
    viewportHeight: number,
): { left: number; top: number; flip: boolean } {
    const fitsRight = anchor.right + box.width <= viewportWidth - 4;
    const rawLeft = fitsRight ? anchor.right : Math.max(4, anchor.left - box.width);
    const centered = anchor.top + anchor.height / 2 - box.height / 2;
    const top = Math.max(4, Math.min(centered, viewportHeight - box.height - 4));
    return { left: Math.max(4, rawLeft), top, flip: !fitsRight };
}

/** 在快照里找落点索引（第一个 mid > pos 的就在它前面） */
export function findSlot(others: { mid: number }[], pos: number): number {
    for (let i = 0; i < others.length; i++) {
        if (pos < others[i].mid) return i;
    }
    return others.length; // 比所有中点都靠后 → 末尾
}

/** 落点索引换算成宿主认识的 (targetId, before=false 表示插在它后面) */
export function resolveDropTarget(ids: string[], slot: number): { targetId: string | null; before: boolean } {
    const i = slot < 0 ? ids.length : slot;
    const at = ids[i];
    if (at !== undefined) return { targetId: at, before: true };
    const prev = ids[i - 1];
    return { targetId: prev ?? null, before: false };
}
