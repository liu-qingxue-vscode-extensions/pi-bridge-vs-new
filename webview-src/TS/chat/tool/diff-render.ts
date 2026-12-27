/**
 * diff-render - edit 工具的统一 diff（来自 pi details.patch）
 */
import { scrollToBottom } from "../bubbles.js";
import { ensureResultHost, refold } from "./dom-helpers.js";

/**
 * B38:edit → 用 pi 给的 unified diff(details.patch)
 * 数据里还有 details.diff(紧凑版)和 firstChangedLine 我们用 patch(有删除行 )
 */
export function renderDiffDetails(bubble: HTMLElement, details: unknown): void {
    const patch = (details as { patch?: unknown } | null)?.patch;
    if (typeof patch !== "string" || !patch.trim()) return;

    const host = ensureResultHost(bubble);
    const body = host.querySelector(".result-body") as HTMLElement;
    body.textContent = "";

    const box = document.createElement("div");
    box.className = "diff-box";

    // B43:折叠单元 = [一段上下文 + 紧接的一处改动]= "一段"
    // 结构:hunk(分组容器)> 多个 .diff-seg(折叠单元)尾部上下文单独放
    let hunk: HTMLElement | null = null;
    /** 攒着的上下文行(还不知道后面有没有改动 有就归入下一段 )*/
    let pending: HTMLElement[] = [];
    /** 当前段(一旦出现改动行就建 后续增删行都进它 )*/
    let seg: HTMLElement | null = null;
    let newLine = 0;
    let oldLine = 0;

    const host2 = (): HTMLElement => hunk ?? box;

    /** 把攒着的上下文倒进某个容器(段的顺序 = 上下文 → 改动 )*/
    const dumpPending = (into: HTMLElement): void => {
        for (const c of pending) into.appendChild(c);
        pending = [];
    };

    let lastSeg: HTMLElement | null = null;

    for (const raw of patch.replace(/\n$/, "").split("\n")) {
        if (raw.startsWith("--- ") || raw.startsWith("+++ ")) continue;

        const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
        if (m) {
            // hunk 交接 ⇒ 残留的上下文是[上一段的下文]⇒ 收回给上一段
            if (pending.length) {
                if (lastSeg) dumpPending(lastSeg);
                else dumpPending(host2());
            }
            seg = null;
            oldLine = Number(m[1]);
            newLine = Number(m[2]);
            hunk = document.createElement("div");
            hunk.className = "diff-hunk";
            const head = document.createElement("div");
            head.className = "diff-hunk-head";
            head.textContent = raw;
            hunk.appendChild(head);
            box.appendChild(hunk);
            continue;
        }

        const kind = raw.startsWith("+") ? "add" : raw.startsWith("-") ? "del" : "ctx";
        const line = document.createElement("div");
        line.className = "diff-line " + kind;
        const ln = document.createElement("span");
        ln.className = "diff-ln";
        if (kind === "add") {
            ln.textContent = String(newLine++);
        } else if (kind === "del") {
            ln.textContent = String(oldLine++);
        } else {
            ln.textContent = String(newLine++);
            oldLine++;
        }
        const lc = document.createElement("span");
        lc.className = "diff-lc";
        lc.textContent = raw;
        line.append(ln, lc);

        if (kind === "ctx") {
            seg = null;
            pending.push(line);
            continue;
        }

        // 增删行 ⇒ 开一个新段(折叠单元 )攒的上下文当它的开头
        if (!seg) {
            seg = document.createElement("div");
            seg.className = "diff-seg fold-seg";
            dumpPending(seg);
            host2().appendChild(seg);
            lastSeg = seg; // 记住它(hunk 交界处要把上文收回来 )
        }
        seg.appendChild(line);
    }
    // 收尾:最后一处改动之后的上下文 ⇒ 它是[最后一段的下文]
    if (pending.length) {
        if (lastSeg) dumpPending(lastSeg);
        else dumpPending(host2());
    }
    body.appendChild(box);
    bubble.dataset.hasDiff = "1";
    refold(bubble);
    scrollToBottom();
}
