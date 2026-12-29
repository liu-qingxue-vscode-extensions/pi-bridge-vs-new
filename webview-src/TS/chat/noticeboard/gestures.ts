/**
 * noticeboard/gestures.ts - 通知面板拖拽手势（底部把手调高度 + 顶栏下拉/上推）
 */
import { statusBarEl, noticeCollapse, noticePanel, noticeResize } from "../dom.js";
import { ui } from "../state.js";
import { post } from "../../post.js";
import { getActiveNoticeTab, setExpanded, clampHeightForViewport, setPanelHeightVar } from "./panel.js";
import { passedDragThreshold, DRAG_THRESHOLD } from "./rules.js";

/** 通知/状态下拉板高度范围与持久化 */
let resizeDrag: { y: number; height: number; tab: "notices" | "status" | "progress"; lastHeight: number } | null = null;

/** 底部把手 resize 手势 */
export function setupResizeGesture(): void {
    noticeResize.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || !ui.panelExpanded) return;
        e.preventDefault();
        e.stopPropagation();
        const height = noticePanel.getBoundingClientRect().height;
        resizeDrag = { y: e.clientY, height, tab: getActiveNoticeTab(), lastHeight: height };
        noticePanel.classList.add("resizing");
        noticeResize.setPointerCapture(e.pointerId);
    });
    noticeResize.addEventListener("pointermove", (e) => {
        if (!resizeDrag) return;
        const next = clampHeightForViewport(resizeDrag.height + (e.clientY - resizeDrag.y));
        resizeDrag.lastHeight = next;
        setPanelHeightVar(next);
    });
    const endResize = (e: PointerEvent): void => {
        if (!resizeDrag) return;
        const drag = resizeDrag;
        resizeDrag = null;
        noticePanel.classList.remove("resizing");
        if (noticeResize.hasPointerCapture(e.pointerId)) noticeResize.releasePointerCapture(e.pointerId);
        const height = clampHeightForViewport(drag.lastHeight);
        ui.noticeHeights[drag.tab] = height;
        post({ kind: "saveNoticePanelHeight", tab: drag.tab, height });
    };
    noticeResize.addEventListener("pointerup", endResize);
    noticeResize.addEventListener("pointercancel", endResize);
}

/** 鼠标按住下拉 / 上推 → 跟手拖动 + 阈值吸附 */
export function setupDragGesture(): void {
    let dragStartY = 0;
    let dragging = false;

    statusBarEl.addEventListener("pointerdown", (e) => {
        // 只在收起时允许"下拉展开"(展开时下拉无用 )
        if (ui.panelExpanded) return;
        dragging = true;
        dragStartY = e.clientY;
        statusBarEl.setPointerCapture(e.pointerId);
    });

    noticeCollapse.addEventListener("pointerdown", (e) => {
        dragging = true;
        dragStartY = e.clientY;
        noticeCollapse.setPointerCapture(e.pointerId);
    });

    statusBarEl.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        if (passedDragThreshold(e.clientY - dragStartY, DRAG_THRESHOLD)) {
            dragging = false;
            setExpanded(true);
        }
    });

    noticeCollapse.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        if (passedDragThreshold(e.clientY - dragStartY, DRAG_THRESHOLD)) {
            dragging = false;
            if (!ui.noticePinned) setExpanded(false, true);
        }
    });

    const stop = (): void => {
        dragging = false;
    };
    statusBarEl.addEventListener("pointerup", stop);
    noticeCollapse.addEventListener("pointerup", stop);
    statusBarEl.addEventListener("pointercancel", stop);
    noticeCollapse.addEventListener("pointercancel", stop);
}
