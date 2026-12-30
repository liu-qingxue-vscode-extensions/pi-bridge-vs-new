/**
 * thinking/translate.ts - 思考过程翻译（仅前端临时替换，不缓存、不落盘）
 *
 * 两种入口共用同一套「按换行切分、最多 2 行同时在途的滑动窗口、逐行替换」：
 *   1. 手动：完整思考块右键「翻译」→ 所有行入队 → 先发 2 行，返回一行再补一行
 *   2. 自动：最新正在输出的思考块 → 以换行为单位增量入队，同样保持最多 2 行在途
 *
 * 原文 DOM 始终保留在隐藏层（markdown 流状态不破坏）；
 * 收起思考块 / 关闭开关 / 重新触发 / 重放快照时丢弃译文并还原原文。
 */
import { messagesEl } from "../dom.js";
import { ui } from "../state.js";
import { post } from "../../post.js";
import { createLogger } from "../../log.js";
import { getMarkdownRaw } from "../markdown.js";
import {
    canTranslateThinking,
    isTranslateInProgress,
    splitThinkingLines,
} from "./rules.js";

const log = createLogger("chat/thinking/translate");

interface LineRun {
    mode: "manual" | "auto";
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
    /** 在途请求：请求 id → 行下标（允许乱序返回，各自落位） */
    inFlight: Map<number, number>;
}

/** 同时最多在途的行请求数：先发 2 行，回来一行再补一行 */
const MAX_LINES_IN_FLIGHT = 2;

const runs = new WeakMap<HTMLElement, LineRun>();
const pending = new Map<number, { run: LineRun; lineIndex: number }>();
let nextId = 1;
let failedAuto = new WeakSet<HTMLElement>();
const busyBubbles = new Set<HTMLElement>();
let translationBusy = false;

/** 上报思考翻译忙闲（宿主据此自动放行等待中的工具结果） */
function setBubbleBusy(bubble: HTMLElement, busy: boolean): void {
    if (busy) busyBubbles.add(bubble);
    else busyBubbles.delete(bubble);
    const next = busyBubbles.size > 0;
    if (next === translationBusy) return;
    translationBusy = next;
    post({ kind: "thinkingTranslationState", busy: next });
}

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

/** 原始文本兜底：取 .think-body 下原始 Markdown 块，排除临时译文层 */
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
    if (run) {
        for (const id of run.inFlight.keys()) pending.delete(id);
        run.inFlight.clear();
        runs.delete(bubble);
    }
    setBubbleBusy(bubble, false);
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

/* ───────────────────────── 共用：逐行译文层与串行队列 ───────────────────────── */

function syncOverlayLines(run: LineRun): void {
    if (!run.overlay) return;
    const lines = run.sourceLines;
    while (run.overlayLines.length < lines.length) {
        const el = document.createElement("div");
        el.className = "think-line";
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

function ensureOverlay(run: LineRun): void {
    if (run.overlay) return;
    const body = bodyOf(run.bubble);
    if (!body) return;
    const overlay = document.createElement("div");
    overlay.className = "md-block think-translated think-lines-translated";
    body.appendChild(overlay);
    body.dataset.translated = "true";
    run.overlay = overlay;
    run.overlayLines = [];
    syncOverlayLines(run);
}

function enqueueCompleteLines(run: LineRun, completeCount: number): void {
    for (let i = run.scanned; i < completeCount; i++) {
        if (run.enqueued.has(i)) continue;
        run.enqueued.add(i);
        if ((run.sourceLines[i] ?? "").trim()) run.queue.push(i);
    }
    run.scanned = Math.max(run.scanned, completeCount);
}

function createRun(mode: LineRun["mode"], bubble: HTMLElement): LineRun {
    return {
        mode,
        bubble,
        overlay: null,
        overlayLines: [],
        sourceLines: [],
        translated: new Map(),
        scanned: 0,
        enqueued: new Set(),
        queue: [],
        inFlight: new Map(),
    };
}

function isRunInProgress(run: LineRun): boolean {
    return isTranslateInProgress({
        pending: run.inFlight.size > 0,
        queued: run.queue.length > 0,
    });
}

function pumpRun(run: LineRun): void {
    if (runs.get(run.bubble) !== run) return;
    if (!ui.translateEnabled) {
        discardThinkingTranslation(run.bubble);
        return;
    }
    if (run.mode === "auto" && !ui.translateAutoLatestThinking) return;
    if (!run.bubble.isConnected || run.bubble.dataset.open !== "true") {
        discardThinkingTranslation(run.bubble);
        return;
    }
    // 滑动窗口：保持最多 2 行在途；每返回一行再补发下一行
    while (run.inFlight.size < MAX_LINES_IN_FLIGHT && run.queue.length > 0) {
        const lineIndex = run.queue.shift()!;
        const text = (run.sourceLines[lineIndex] ?? "").trim();
        if (!text) continue;
        const id = nextId++;
        run.inFlight.set(id, lineIndex);
        pending.set(id, { run, lineIndex });
        setBubbleBusy(run.bubble, true);
        setTranslating(run.bubble, true);
        post({ kind: "translateText", id, text });
    }
    if (run.inFlight.size === 0 && run.queue.length === 0) {
        setBubbleBusy(run.bubble, false);
        setTranslating(run.bubble, false);
    }
}

/* ───────────────────────── 手动模式（已完整思考块，按行多个调用） ───────────────────────── */

/** 右键「翻译」触发（只允许已完整且展开的思考块）；翻译进行中时幂等忽略重复触发 */
export function translateThinkingBubble(bubble: HTMLElement): void {
    const done = bubble.dataset.thinkDone === "true";
    if (!canTranslateThinking(ui.translateEnabled, bubble.dataset.open === "true", done)) return;
    const existing = runs.get(bubble);
    if (existing && isRunInProgress(existing)) return; // 幂等：忽略这次重复操作
    discardThinkingTranslation(bubble);
    const body = bodyOf(bubble);
    if (!body) return;
    const raw = getMarkdownRaw(body) || originalThinkingText(body);
    const { lines } = splitThinkingLines(raw, true);
    if (lines.length === 0) return;
    const run = createRun("manual", bubble);
    run.sourceLines = lines;
    enqueueCompleteLines(run, lines.length);
    if (run.queue.length === 0) return;
    runs.set(bubble, run);
    pumpRun(run);
}

/* ───────────────────────── 自动模式（最新思考块，按行增量入队） ───────────────────────── */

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
        run = createRun("auto", bubble);
        runs.set(bubble, run);
        discardOtherAutoTranslations(bubble);
    }
    const { lines, completeCount } = splitThinkingLines(raw, done);
    run.sourceLines = lines;
    syncOverlayLines(run);
    enqueueCompleteLines(run, completeCount);
    pumpRun(run);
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

/** 宿主返回的翻译结果（逐行落位） */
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
    if (runs.get(run.bubble) !== run || !run.inFlight.has(payload.id)) return;
    run.inFlight.delete(payload.id);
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
    const lineIndex = rec.lineIndex;
    run.translated.set(lineIndex, payload.text);
    if (!run.overlay) ensureOverlay(run);
    else syncOverlayLines(run);
    const lineEl = run.overlayLines[lineIndex];
    if (lineEl) flash(lineEl);
    pumpRun(run);
}
