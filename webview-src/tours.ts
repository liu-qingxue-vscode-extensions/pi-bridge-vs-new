/**
 * tours.ts - 剧本面板前端：列出当前项目的剧本，选一个播放/从某帧播放/删除
 */
import { setupPanelCloseShortcut } from "./TS/panel-shortcut.js";
import { setupPanelListNav } from "./TS/panel-list-nav.js";
import { post } from "./TS/post.js";
import { needEl } from "./TS/get-dom.js";
import type { BackendMessage } from "../pub-type/backend-msg.js";
import type { TourView } from "../pub-type/backend-tour-msg.js";

const listEl = needEl("list");
const countEl = needEl("count");
const dirEl = needEl("dir");
const reloadBtn = needEl("reload") as HTMLButtonElement;
const toastEl = needEl("toast");

let tours: TourView[] = [];
const expanded = new Set<string>();

function truncate(text: string, max: number): string {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function stepTooltip(s: TourView["steps"][number]): string {
    const range = `${s.file}:${s.line}${s.endLine !== undefined && s.endLine !== s.line ? `-${s.endLine}` : ""}`;
    const hash = s.commit ? s.commit.slice(0, 7) : "?";
    const subject = s.commitSubject ? `「${truncate(s.commitSubject, 40)}」` : "";
    const anchor = `锚点 ${hash}${subject ? " " + subject : ""}`;
    if (s.broken) {
        return `${range}\n${anchor}\n⚠ 已失效：${s.brokenReason ?? "代码已变更"}`;
    }
    return `${range}\n${anchor}\n点击从第 ${s.index} 帧开始播放`;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(text: string, err = false): void {
    toastEl.textContent = text;
    toastEl.dataset.show = "1";
    toastEl.dataset.kind = err ? "err" : "ok";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toastEl.dataset.show = "0";
    }, 2400);
}

function mkBtn(text: string, title: string, cls = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = "tr-btn " + cls;
    b.textContent = text;
    b.title = title;
    return b;
}

function render(): void {
    listEl.textContent = "";
    countEl.textContent = tours.length ? `${tours.length} 个剧本` : "";
    if (tours.length === 0) {
        const empty = document.createElement("div");
        empty.className = "tr-empty";
        empty.textContent = "当前项目还没有剧本（让 AI 用 vs_tour_create 生成一份讲解剧本）";
        listEl.appendChild(empty);
        return;
    }

    for (const t of tours) {
        const card = document.createElement("div");
        card.className = "tr-item";

        const head = document.createElement("div");
        head.className = "tr-head";

        const isCollapsed = !expanded.has(t.id);
        card.className = "tr-item" + (isCollapsed ? " collapsed" : "");

        const main = document.createElement("div");
        main.className = "tr-main";
        const title = document.createElement("div");
        title.className = "tr-title";
        title.textContent = `${isCollapsed ? "▸" : "▾"} ${t.title}`;
        const meta = document.createElement("div");
        meta.className = "tr-meta";
        const when = new Date(t.updatedAt ?? t.createdAt).toLocaleString();
        meta.textContent =
            `${t.stepCount} 帧` +
            (t.brokenCount > 0 ? ` · ${t.brokenCount} 帧失效` : "") +
            ` · ${when}`;
        main.append(title, meta);


        const actions = document.createElement("div");
        actions.className = "tr-actions";
        const playBtn = mkBtn("播放", "从第一帧开始播放", "primary");
        playBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            post({ kind: "tourPlay", id: t.id });
        });
        const delBtn = mkBtn("删除", "删除这份剧本（会二次确认）", "danger");
        delBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            post({ kind: "tourDelete", id: t.id });
        });
        actions.append(playBtn, delBtn);
        head.append(main, actions);
        head.addEventListener("click", (e) => {
            const target = e.target instanceof HTMLElement ? e.target : null;
            if (target?.closest("button")) return;
            if (expanded.has(t.id)) expanded.delete(t.id);
            else expanded.add(t.id);
            render();
        });

        const divider = document.createElement("div");
        divider.className = "tr-divider";
        divider.title = isCollapsed ? "点击展开这个剧本" : "点击收起这个剧本";
        divider.addEventListener("click", () => {
            if (expanded.has(t.id)) expanded.delete(t.id);
            else expanded.add(t.id);
            render();
        });

        const steps = document.createElement("div");
        steps.className = "tr-steps";
        if (isCollapsed) steps.hidden = true;
        for (const s of t.steps) {
            const row = document.createElement("div");
            row.className = "tr-step" + (s.broken ? " broken" : "");
            row.title = stepTooltip(s);
            const idx = document.createElement("span");
            idx.className = "tr-step-idx";
            idx.textContent = `${s.index}.`;
            const body = document.createElement("div");
            body.className = "tr-step-main";
            const file = document.createElement("div");
            file.className = "tr-step-file";
            file.textContent = `${s.file}:${s.line}${s.endLine !== undefined ? `-${s.endLine}` : ""}`;
            const note = document.createElement("div");
            note.className = "tr-step-note";
            note.textContent = s.broken
                ? `⚠ 已失效：${s.brokenReason ?? "代码已变更"}`
                : s.notePreview || "（无讲解）";
            body.append(file, note);
            row.append(idx, body);
            row.addEventListener("click", () => post({ kind: "tourPlay", id: t.id, step: s.index }));
            steps.appendChild(row);
        }

        card.append(head, divider, steps);
        listEl.appendChild(card);
    }
}

window.addEventListener("message", (e: MessageEvent) => {
    const msg = e.data as BackendMessage;
    if (msg?.kind === "tours") {
        tours = msg.payload.tours;
        const ids = new Set(tours.map((t) => t.id));
        for (const id of [...expanded]) if (!ids.has(id)) expanded.delete(id);
        dirEl.textContent = msg.payload.dir;
        dirEl.title = msg.payload.dir;
        render();
        return;
    }
    if (msg?.kind === "tourToast") {
        toast(msg.payload.text, msg.payload.err);
        return;
    }
});

reloadBtn.addEventListener("click", () => post({ kind: "openTours" }));
post({ kind: "openTours" });

// 面板聚焦时再按同一个键 → 关闭面板并回到聊天
setupPanelCloseShortcut("t");

// 上下键选择剧本；Enter 播放（等同点击该剧本的播放按钮）
setupPanelListNav(listEl, {
    selector: ".tr-item",
    onEnter: (el) => {
        const play = el.querySelector<HTMLElement>(".tr-btn.primary");
        if (play) play.click();
        else el.click();
    },
});
