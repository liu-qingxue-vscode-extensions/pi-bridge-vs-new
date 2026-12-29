/**
 * thinking/translate.ts - 思考过程翻译（仅前端临时替换，不缓存、不落盘）
 *
 * 两种模式：
 *   1. 手动：完整思考块右键「翻译」→ 整段一次请求 → 临时译文层替换并闪一下
 *   2. 自动：最新正在输出的思考块 → 以换行为单位、串行请求 → 逐行替换（首次结果到达才挂译文层）
 *
 * 原文 DOM 始终保留在隐藏层（markdown 流状态不破坏）；
 * 收起思考块 / 关闭开关 / 重新触发 / 重放快照时丢弃译文并还原原文。
 */
import { messagesEl } from "../dom.js";
import { ui } from "../state.js";
import { post } from "../../post.js";
import { createLogger } from "../../log.js";
import { getMarkdownRaw } from "../markdown.js";
import { canTranslateThinking, isTranslateInProgress, splitThinkingLines } from "./rules.js";

const log = createLogger("chat/thinking/translate");

interface ManualRun {
    mode: "manual";
    bubble: HTMLElement;
    pendingId: number | null;
}

interface AutoRun {
    mode: "auto";
    bubble: HTMLElement;
    /** 译文层（首次有译文结果时才创建；内部逐行显示） */
    overlay: HTMLElement | null;
    overlayLines: HTMLElement[];
    sourceLines: string[];
    translated: Map<number, string>;
    /** 已经扫描入队的完整行数 */
    scanned: number;
    enqueued: Set<number>;
    queue: number[];
    pendingId: number | null;
    pendingLineIndex: number | null;
}

type Run = ManualRun | AutoRun;

const runs = new WeakMap<HTMLElement, Run>();
const pending = new Map<number, { run: Run }>();
let nextId = 1;
let failedAuto = new WeakSet<HTMLElement>();

function bodyOf(bubble: HTMLElement): HTMLElement | null {
    return bubble.querySelector<HTMLElement>(".think-body");
}

/** 切换思考块头部「翻译 + 转圈」状态 */
function setTranslating(bubble: HTMLElement, active: boolean): void {
    const status = bubble.querySelector<HTMLElement>(".think-translate-status");
    if (status) status.dataset.active = active ? "true" : "false";
}

function flash(el: HTMLElement): void {
    el.classList.remove("think-translate-flash");
    void el.offsetWidth; // 强制回流以便重复触发动画
    el.classList.add("think-translate-flash");
    window.setTimeout(() => el.classList.remove("think-translate-flash"), 520);
}

/** 原始文本：取 .think-body 下原始 Markdown 块，排除临时译文层 */
function originalThinkingText(body: HTMLElement): string {
    const parts: string[] = [];
    for (const el of body.querySelectorAll<HTMLElement>(":scope > .md-block:not(.think-translated)")) {
        const text = (el.textContent ?? "").trim();
        if (text) parts.push(text);
    }
    return parts.join("\n\n");
}

/** 丢弃某个思考块的翻译，还原显示原文 */
export function discardThinkingTranslation(bubble: HTMLElement): void {
    const run = runs.get(bubble);
    if (run && run.pendingId !== null) pending.delete(run.pendingId);
    if (run) runs.delete(bubble);
    setTranslating(bubble, false);
    const body = bodyOf(bubble);
    if (!body) return;
    for (const el of body.querySelectorAll<HTMLElement>(":scope > .think-translated")) el.remove();
    delete body.dataset.translated;
}

/** 丢弃所有自动翻译（关闭自动翻译开关时） */
function discardAutoTranslations(): void {
    for (const bubble of messagesEl.querySelectorAll<HTMLElement>(".bubble.thinking")) {
        const run = runs.get(bubble);
        if (run?.mode === "auto") discardThinkingTranslation(bubble);
    }
}

/** 丢弃当前所有思考块翻译（关闭总开关） */
export function discardAllThinkingTranslations(): void {
    for (const bubble of messagesEl.querySelectorAll<HTMLElement>(".bubble.thinking")) {
        discardThinkingTranslation(bubble);
    }
}

/** 应用翻译开关变化（styleVars 到达时调用） */
export function applyTranslateSettings(enabled: boolean, autoLatestThinking: boolean): void {
    const prevEnabled = ui.translateEnabled;
    const prevAuto = ui.translateAutoLatestThinking;
    if (prevEnabled && !enabled) discardAllThinkingTranslations();
    else if (prevAuto && !autoLatestThinking) discardAutoTranslations();
    ui.translateEnabled = enabled;
    ui.translateAutoLatestThinking = autoLatestThinking;
    if (enabled && autoLatestThinking && (!prevEnabled || !prevAuto)) {
        failedAuto = new WeakSet();
        // 开关在思考进行中打开 → 立即接管当前最新思考块
        const active = messagesEl.querySelectorAll<HTMLElement>('.bubble.thinking[data-think-done="false"]');
        const bubble = active[active.length - 1];
        if (bubble && bubble.dataset.open === "true") {
            const body = bodyOf(bubble);
            if (body) syncAutoThinking(bubble, getMarkdownRaw(body), false);
        }
    }
}

function discardOtherAutoTranslations(keep: HTMLElement): void {
    for (const bubble of messagesEl.querySelectorAll<HTMLElement>(".bubble.thinking")) {
        if (bubble === keep) continue;
        const run = runs.get(bubble);
        if (run?.mode === "auto") discardThinkingTranslation(bubble);
    }
}

/* ───────────────────────── 手动模式 ───────────────────────── */

function isRunInProgress(run: Run): boolean {
    return isTranslateInProgress({
        pending: run.pendingId !== null,
        queued: run.mode === "auto" && run.queue.length > 0,
    });
}

/** 右键「翻译」触发（只允许已完整且展开的思考块）：整段发送；已有翻译进行中则幂等忽略 */
export function translateThinkingBubble(bubble: HTMLElement): void {
    const done = bubble.dataset.thinkDone === "true";
    if (!canTranslateThinking(ui.translateEnabled, bubble.dataset.open === "true", done)) return;
    const existing = runs.get(bubble);
    if (existing && isRunInProgress(existing)) return; // 幂等：丢弃这次重复操作，不打断进行中的翻译
    discardThinkingTranslation(bubble);
    const body = bodyOf(bubble);
    if (!body) return;
    const text = originalThinkingText(body);
    if (!text) return;
    const run: ManualRun = { mode: "manual", bubble, pendingId: null };
    runs.set(bubble, run);
    setTranslating(bubble, true);
    const id = nextId++;
    run.pendingId = id;
    pending.set(id, { run });
    post({ kind: "translateText", id, text });
}

/* ───────────────────────── 自动模式（换行颗粒度、串行） ───────────────────────── */

function syncAutoOverlayLines(run: AutoRun): void {
    if (!run.overlay) return;
    const lines = run.sourceLines;
    while (run.overlayLines.length < lines.length) {
        const el = document.createElement("div");
        el.className = "think-auto-line";
        run.overlay.appendChild(el);
        run.overlayLines.push(el);
    }
    while (run.overlayLines.length > lines.length) {
        run.overlayLines.pop()?.remove();
    }
    for (let i = 0; i < lines.length; i++) {
        const el = run.overlayLines[i];
        const target = run.translated.get(i) ?? lines[i];
        if (el.textContent !== target) el.textContent = target;
    }
}

function ensureAutoOverlay(run: AutoRun): void {
    if (run.overlay) return;
    const body = bodyOf(run.bubble);
    if (!body) return;
    const overlay = document.createElement("div");
    overlay.className = "md-block think-translated think-auto-translated";
    body.appendChild(overlay);
    body.dataset.translated = "true";
    run.overlay = overlay;
    run.overlayLines = [];
    syncAutoOverlayLines(run);
}

function enqueueCompleteLines(run: AutoRun, completeCount: number): void {
    for (let i = run.scanned; i < completeCount; i++) {
        if (run.enqueued.has(i)) continue;
        run.enqueued.add(i);
        if ((run.sourceLines[i] ?? "").trim()) run.queue.push(i);
    }
    run.scanned = Math.max(run.scanned, completeCount);
}

function pumpAuto(run: AutoRun): void {
    if (runs.get(run.bubble) !== run) return;
    if (run.pendingId !== null) return;
    if (!ui.translateEnabled || !ui.translateAutoLatestThinking) return;
    if (!run.bubble.isConnected || run.bubble.dataset.open !== "true") {
        discardThinkingTranslation(run.bubble);
        return;
    }
    while (run.queue.length > 0) {
        const lineIndex = run.queue.shift()!;
        const text = (run.sourceLines[lineIndex] ?? "").trim();
        if (!text) continue;
        const id = nextId++;
        run.pendingId = id;
        run.pendingLineIndex = lineIndex;
        pending.set(id, { run });
        setTranslating(run.bubble, true);
        post({ kind: "translateText", id, text });
        return;
    }
    setTranslating(run.bubble, false);
}

function syncAutoThinking(bubble: HTMLElement, raw: string, done: boolean): void {
    if (!ui.translateEnabled || !ui.translateAutoLatestThinking) return;
    if (failedAuto.has(bubble)) return;
    if (!bubble.isConnected || bubble.dataset.open !== "true") {
        const existing = runs.get(bubble);
        if (existing?.mode === "auto") discardThinkingTranslation(bubble);
        return;
    }
    let run = runs.get(bubble);
    if (run && run.mode !== "auto") return; // 已有手动译文时不抢
    if (!run) {
        // 自动只处理仍在输出的思考块；已结束的历史块走右键手动翻译
        if (bubble.dataset.thinkDone === "true") return;
        run = {
            mode: "auto",
            bubble,
            overlay: null,
            overlayLines: [],
            sourceLines: [],
            translated: new Map(),
            scanned: 0,
            enqueued: new Set(),
            queue: [],
            pendingId: null,
            pendingLineIndex: null,
        };
        runs.set(bubble, run);
        discardOtherAutoTranslations(bubble);
    }
    const { lines, completeCount } = splitThinkingLines(raw, done);
    run.sourceLines = lines;
    syncAutoOverlayLines(run);
    enqueueCompleteLines(run, completeCount);
    pumpAuto(run);
}

/** 思考流式增量到达：更新自动翻译队列 */
export function onThinkingDelta(bubble: HTMLElement): void {
    if (!ui.translateEnabled || !ui.translateAutoLatestThinking) return;
    const body = bodyOf(bubble);
    if (!body) return;
    syncAutoThinking(bubble, getMarkdownRaw(body), false);
}

/** 思考结束：把最后未换行的尾行也入队（仅在块保持展开时调用） */
export function finishAutoThinking(bubble: HTMLElement): void {
    const run = runs.get(bubble);
    if (!run || run.mode !== "auto") return;
    if (!ui.translateEnabled || !ui.translateAutoLatestThinking) {
        discardThinkingTranslation(bubble);
        return;
    }
    if (failedAuto.has(bubble)) return;
    const body = bodyOf(bubble);
    if (!body) return;
    syncAutoThinking(bubble, getMarkdownRaw(body), true);
}

/* ───────────────────────── 结果分发 ───────────────────────── */

/** 宿主返回的翻译结果 */
export function handleTranslateResult(payload: {
    id: number;
    ok: boolean;
    text?: string;
    error?: string;
}): void {
    if (typeof payload.id !== "number") return;
    const rec = pending.get(payload.id);
    if (!rec) return;
    pending.delete(payload.id);
    const run = rec.run;
    if (runs.get(run.bubble) !== run || run.pendingId !== payload.id) return;
    run.pendingId = null;
    const bubble = run.bubble;
    if (!bubble.isConnected || bubble.dataset.open !== "true") {
        discardThinkingTranslation(bubble);
        return;
    }
    if (!payload.ok || typeof payload.text !== "string") {
        log.warn(`思考翻译失败: ${payload.error ?? "未知错误"}`);
        if (run.mode === "auto") failedAuto.add(bubble);
        discardThinkingTranslation(bubble);
        return;
    }
    if (run.mode === "manual") {
        setTranslating(bubble, false);
        const body = bodyOf(bubble);
        if (!body) {
            discardThinkingTranslation(bubble);
            return;
        }
        const translated = document.createElement("div");
        translated.className = "md-block think-translated";
        translated.textContent = payload.text;
        body.appendChild(translated);
        body.dataset.translated = "true";
        flash(translated);
        return;
    }
    const lineIndex = run.pendingLineIndex;
    run.pendingLineIndex = null;
    if (lineIndex === null) {
        discardThinkingTranslation(bubble);
        return;
    }
    run.translated.set(lineIndex, payload.text);
    if (!run.overlay) ensureAutoOverlay(run);
    else syncAutoOverlayLines(run);
    const lineEl = run.overlayLines[lineIndex];
    if (lineEl) flash(lineEl);
    pumpAuto(run);
}
