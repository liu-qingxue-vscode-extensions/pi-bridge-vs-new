/**
 * markdown/mermaid.ts - Mermaid 按需加载与串行渲染
 */
import { messagesEl } from "../dom.js";
import { createLogger } from "../../log.js";

const log = createLogger("chat/markdown");

/** mermaid.js 的地址(由宿主注入到 <meta> )*/
function mermaidUri(): string {
    return document.querySelector('meta[name="pi-mermaid-uri"]')?.getAttribute("content") ?? "";
}

interface MermaidLike {
    render(id: string, src: string): Promise<{ svg: string }>;
}

/** 懒加载:只注入一次 之后复用同一个 Promise */
let mermaidLoad: Promise<MermaidLike> | undefined;

function loadMermaid(): Promise<MermaidLike> {
    if (!mermaidLoad) {
        const uri = mermaidUri();
        mermaidLoad = new Promise<MermaidLike>((resolve, reject) => {
            if (!uri) {
                reject(new Error("宿主没注入 mermaid 地址"));
                return;
            }
            const s = document.createElement("script");
            s.src = uri;
            // CSP 的 script-src 已允许同源 不需要 nonce
            s.onload = () => resolve((window as unknown as { mermaid: MermaidLike }).mermaid);
            s.onerror = () => reject(new Error("mermaid.js 加载失败"));
            document.head.appendChild(s);
        });
    }
    return mermaidLoad;
}

let mermaidSeq = 0;
/** 待渲染队列 + 串行锁(防重复渲染 )*/
const pendingMermaid = new Set<HTMLElement>();
let mermaidBusy = false;

/**
 * 把还没渲染的 ```mermaid 块渲染成图
 *
 * [去重]用 data-mermaid-done 标记（流式会反复调用，但每个块只处理一次）
 * [失败处理]保留源码，只在下面附一行错误（用户还能看到原始 mermaid 文本）
 */
async function renderMermaidBlocks(): Promise<void> {
    const fresh = [
        ...messagesEl.querySelectorAll<HTMLElement>(".code-mermaid:not([data-mermaid-done])"),
    ];
    // 关键:[同步]打标记 别等 await 之后
    //   用户实测的 bug:图被渲染了 3 次
    //   根因:done 是在异步里设的 三次调用几乎同时跑
    for (const b of fresh) {
        b.dataset.mermaidDone = "1";
        pendingMermaid.add(b);
    }
    if (pendingMermaid.size === 0) return;

    // 串行化 mermaid.render 并发会互相干扰(id / 内部状态 )
    if (mermaidBusy) return;
    mermaidBusy = true;
    try {
        let mermaid: MermaidLike | undefined;
        try {
            mermaid = await loadMermaid();
        } catch (err) {
            for (const b of pendingMermaid) {
                b.setAttribute("data-show-src", ""); // 失败就露出源码
                const tg = b.querySelector<HTMLElement>("[data-mermaid-toggle]");
                if (tg) tg.textContent = "渲染";
                const tip = document.createElement("div");
                tip.className = "mermaid-err";
                tip.textContent = `Mermaid 未能加载:${String(err)}`;
                b.appendChild(tip);
            }
            pendingMermaid.clear();
            return;
        }
        if (!mermaid) return;

        // 渲染过程中可能又有新块进来 所以做成"边做边取"
        while (pendingMermaid.size > 0) {
            const b = pendingMermaid.values().next().value as HTMLElement;
            pendingMermaid.delete(b);
            const src = b.querySelector("code")?.textContent ?? "";
            try {
                const { svg } = await mermaid.render(`pi-mermaid-${++mermaidSeq}`, src);
                const out = document.createElement("div");
                out.className = "mermaid-out";
                out.innerHTML = svg;
                b.appendChild(out);
            } catch (err) {
                // B47:失败 ⇒ [静默回退成普通代码块](用户明确要求的 )
                // 语法错就语法错 用户能看到源码就够了
                log.debug(`mermaid 语法错误(已回退成代码块):${String(err).slice(0, 120)}`);
                b.setAttribute("data-show-src", ""); // 露出源码 ⇒ 就是个普通代码块
                const tg = b.querySelector<HTMLElement>("[data-mermaid-toggle]");
                if (tg) tg.textContent = "渲染"; // (点了会再试一次 )
                // 防 mermaid 留垃圾:清掉它可能插到 body 上的临时容器
                for (const junk of document.querySelectorAll(
                    "body > [id^='dpi-mermaid'], body > [id^='mermaid-']",
                )) {
                    junk.remove();
                }
            }
        }
    } finally {
        mermaidBusy = false;
        // 收尾时如果又攒了新的(渲染期间来的)再跑一轮
        if ([...messagesEl.querySelectorAll(".code-mermaid:not([data-mermaid-done])")].length > 0) {
            scheduleMermaid();
        }
    }
}

let mermaidScheduled = false;

/** 渲染流程调这个 异步排队 不阻塞流式（rAF 合并） */
export function scheduleMermaid(): void {
    if (mermaidScheduled) return;
    mermaidScheduled = true;
    requestAnimationFrame(() => {
        mermaidScheduled = false;
        void renderMermaidBlocks();
    });
}
