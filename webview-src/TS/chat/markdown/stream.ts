/**
 * markdown/stream.ts - 流式 Markdown：块级切分、闭合块缓存、尾块增量渲染
 *
 * [流式核心难点]
 *   pi 逐字符吐，而 MD 解析器要完整文本；全量重渲染会闪 + 卡。
 *   → 按空行切块：已闭合块只渲染一次，只重渲染尾块。
 *   → 闭合块用 richParser（KaTeX），尾块用 plainParser（否则 $ 长的时候反复重排闪）。
 *   → 代码块围栏内不切；出现脚注定义时整段渲染。
 */
import { escapeHtml, plainParser, richParser } from "../marked-setup.js";
import { createLogger } from "../../log.js";
import { hasFootnoteDefinition, splitBlocks } from "./rules.js";
import { scheduleHighlight } from "./highlight.js";
import { scheduleMermaid } from "./mermaid.js";

const log = createLogger("chat/markdown");
/** 排查日志开关：默认关闭；需要排查 Markdown 渲染时改 true */
const TRACE_MARKDOWN = false;

interface MdState {
    /** 累积的原文 */
    raw: string;
    /**
     * 已渲染的块。
     * src 是上次渲染时的原文，用来判断"这块变了没有"。
     * 不能用"已渲染多少块"这种计数：流式时最后一块可能在闭合之后还在长
     * （列表尤其明显——项写完了但后面的空行先到），计数一旦推进就再也追不回来。
     */
    blocks: { el: HTMLElement; src: string }[];
}

/** 每个气泡自己一份状态 用 WeakMap 挂在 DOM 上 */
const states = new WeakMap<HTMLElement, MdState>();
/** 本帧待渲染的流式气泡（rAF 合并多个 delta） */
const dirtyHosts = new Set<HTMLElement>();

/** 渲染一段 MD → HTML(失败就退回纯文本 不能让渲染错误吃掉内容 )*/
function renderMd(src: string, rich: boolean): string {
    if (!src.trim()) return "";
    try {
        const parser = rich ? richParser : plainParser;
        return parser.parse(src, { async: false }) as string;
    } catch {
        return `<p>${escapeHtml(src)}</p>`;
    }
}

/** 把当前累积内容渲染到已闭合块 + 尾块（流式 rAF 合并后调用） */
function renderStreamTail(host: HTMLElement): void {
    const st = states.get(host);
    if (!st) return;
    const { closed, tail } = splitBlocks(st.raw);
    const changed = syncBlocks(host, st, closed, true);

    // 尾块:每次重渲染它 用 plainParser(不带公式 否则会闪 )
    let tailEl = host.querySelector<HTMLElement>(":scope > .md-tail");
    if (!tailEl) {
        tailEl = document.createElement("div");
        tailEl.className = "md-block md-tail";
    }
    // 每次都要重新挂到末尾:上面刚把新的闭合块 append 进来,
    // 旧的尾块会被顶到它们前面,不挪的话渲染顺序就倒过来了
    host.appendChild(tailEl);
    tailEl.innerHTML = renderMd(tail, false);

    // 只有闭合块真的新增/变化时才需要扫描高亮/图（否则每个 delta 都扫整棵 DOM 很卡）
    if (changed) {
        scheduleMermaid();
        scheduleHighlight();
    }
}

/**
 * 把切分结果同步到 DOM。
 * 只做"更新"和"新增",不做删除——块数变少只会发生在切分规则变化时,
 * 留着旧元素最多是多余的,删错了却是内容消失。
 */
function syncBlocks(host: HTMLElement, st: MdState, closed: string[], rich: boolean): boolean {
    let changed = false;
    for (let i = 0; i < closed.length; i++) {
        const src = closed[i];
        const rec = st.blocks[i];
        if (rec) {
            if (rec.src === src) continue;
            // 这块在闭合之后又长了 → 重渲染。不做的话,后续内容等于石沉大海
            if (TRACE_MARKDOWN) log.debug(`[md] 块 ${i} 内容变化重渲染 ${rec.src.length}->${src.length}`);
            rec.el.innerHTML = renderMd(src, rich);
            rec.src = src;
            changed = true;
        } else {
            const el = document.createElement("div");
            el.className = "md-block";
            el.innerHTML = renderMd(src, rich);
            host.appendChild(el);
            st.blocks.push({ el, src });
            if (TRACE_MARKDOWN) log.debug(`[md] 新块 ${i} 长=${src.length} 首=${src.slice(0, 30).replace(/\n/g, "⏎")}`);
            changed = true;
        }
    }
    return changed;
}

/**
 * 追加一段流式文本并重渲染(增量 )
 * @param host 气泡元素(内容都塞进它里面 )
 * @param delta 新到的文本片段
 */
export function appendMarkdown(host: HTMLElement, delta: string): void {
    let st = states.get(host);
    if (!st) {
        st = { raw: "", blocks: [] };
        states.set(host, st);
        host.classList.add("md");
    }
    st.raw += delta;

    // 脚注模式:整段渲染
    //   引用块和定义块在不同块里 单块渲染解析不出来
    //   代价可接受(脚注少见 定义总在末尾 )
    if (hasFootnoteDefinition(st.raw)) {
        renderMarkdown(host, st.raw);
        return;
    }

    // 流式合并：同一帧内收到的多个 delta 只重渲染一次尾块（rAF）
    if (dirtyHosts.has(host)) return;
    dirtyHosts.add(host);
    requestAnimationFrame(() => {
        if (!dirtyHosts.delete(host)) return;
        renderStreamTail(host);
    });
}

/**
 * 段结束:把尾块"封"成普通块
 *
 * 尾块会一直被重渲染 但段结束后它内容已定 → 封掉后下次续写不会串到它；
 * 顺便用 richParser 重渲染一次 让尾部的公式/图生效。
 */
export function finishMarkdown(host: HTMLElement): void {
    const st = states.get(host);
    if (!st) return;
    dirtyHosts.delete(host);
    if (hasFootnoteDefinition(st.raw)) {
        renderMarkdown(host, st.raw);
        return;
    }

    const { closed, tail } = splitBlocks(st.raw);
    syncBlocks(host, st, closed, true);

    // tail 可能因为 rAF 还没渲染过而还不存在 → 这里补建
    let tailEl = host.querySelector<HTMLElement>(":scope > .md-tail");
    if (!tailEl) {
        tailEl = document.createElement("div");
        tailEl.className = "md-block md-tail";
        host.appendChild(tailEl);
    } else {
        host.appendChild(tailEl);
    }
    // 尾部内容已定 → 用 rich 再渲染一次 公式这时才真正排版
    tailEl.innerHTML = renderMd(tail, true);
    tailEl.classList.remove("md-tail");
    // 把它也记进 blocks:之后如果续写,这块的内容会拿来比较
    st.blocks.push({ el: tailEl, src: tail });

    scheduleMermaid();
    scheduleHighlight();
}

/**
 * 整段渲染(脚注模式 / 历史重放 )
 *
 * 必须[一次性]交给 marked 不能再切块
 *   否则脚注的引用与定义分属两块 → 解析不出来
 */
/** 读取流式 Markdown 累积原文（没有状态时返回空串） */
export function getMarkdownRaw(host: HTMLElement): string {
    return states.get(host)?.raw ?? "";
}

export function renderMarkdown(host: HTMLElement, raw: string): void {
    dirtyHosts.delete(host);
    host.classList.add("md");
    host.textContent = "";
    const el = document.createElement("div");
    el.className = "md-block";
    el.innerHTML = renderMd(raw, true);
    host.appendChild(el);
    states.set(host, { raw, blocks: [{ el, src: raw }] });
    scheduleMermaid();
    scheduleHighlight();
}
