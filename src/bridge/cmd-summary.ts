/**
 * cmd-summary - 从 bash 命令里提取[主体命令](B38)
 *
 * [为什么在宿主侧做?]
 *   真解析要用库(bash-parser 出 bash 的 AST)六百多 KB
 *   放宿主 = 不增加前端包体积 解析失败也不影响渲染
 *   前端只收到一个字符串数组 它不碰语法
 *
 * [为什么不用 shell-quote 自己啃?]
 *   实测下来那是无底洞:for/do/done,if/case,函数,heredoc,$(...)...
 *   修一个冒一个 用 AST 一次到位
 *
 * [三条通道都从这里出摘要]
 *   实时: main 的 tool_execution_start(bash)
 *   重放: SessionController.replay 后 bashCallsOfMessages
 *   快照重建: chat ready 时 bashCallsOfBubbles(前端 cmdCache 是空的)
 */
import type { ReplayMessage } from "./replay.js";
import type { SnapBlock } from "../../pub-type/backend-chat-msg/tool-block.js";
import { createVSLogger } from "../logger.js";
const log = createVSLogger("bridge/cmd-summary")

// B43:宿主打成 CJS(esbuild)后,require 就是标准的 CommonJS require
//   原来用 createRequire(import.meta.url) 而 import.meta 在 CJS 里是 undefined
//   ⇒ 激活直接抛错("Received undefined")
//   (下面这个 declare 只在类型层 运行时用的是真 require )
declare const require: (id: string) => unknown;
/** bash-parser:解析成 AST(异步)*/
const parseBash = require("bash-parser") as (src: string) => Promise<unknown>;

/** 只是前缀 真正干活的是它后面那个词 */
const PREFIX = new Set([
    "sudo", "doas", "env", "time", "nohup", "nice", "ionice",
    "stdbuf", "xargs", "exec", "builtin", "command",
]);

/** 显示名修正(`[` 其实就是 test 命令)*/
const RENAME: Record<string, string> = { "[": "test", "[[": "test" };

interface Node {
    type?: string;
    name?: unknown;
    suffix?: unknown[];
    [k: string]: unknown;
}

const wordText = (w: unknown): string => {
    if (typeof w === "string") return w;
    const t = (w as { text?: unknown } | null)?.text;
    return typeof t === "string" ? t : "";
};

/** 命令名可能是单个 Word 也可能是一串(`sudo cat` 里 cat 落在 suffix)*/
function pickName(node: Node): string {
    const first = wordText(node.name);
    if (first && !PREFIX.has(first)) return first;
    // 前缀词 → 到 suffix 里找第一个"像命令"的词
    for (const s of node.suffix ?? []) {
        const t = wordText(s);
        if (!t) continue;
        if (t.startsWith("-")) continue; // 选项
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) continue; // 赋值
        if (t.startsWith("$")) continue; // 变量
        return t;
    }
    return first; // 实在找不到就返回前缀词本身(至少有信息)
}

/** 深度遍历整棵 AST 只收 Command 节点(子命令天然也会被走到 )*/
function walk(node: unknown, out: string[]): void {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
        for (const n of node) walk(n, out);
        return;
    }
    const n = node as Node;
    if (n.type === "Command") {
        const name = pickName(n);
        if (name) out.push(RENAME[name] ?? name);
    }
    for (const k of Object.keys(n)) {
        if (k === "loc" || k === "type") continue;
        walk(n[k], out);
    }
}

/** 解析结果缓存(同一命令反复重算没意义; 重放/重建时会重复问) */
const cache = new Map<string, string[]>();
const MAX_CACHE = 500;

/** 去掉 heredoc 正文(避免 python 脚本里的代码被当成 shell 命令) */
function stripHeredocBodies(cmd: string): string {
    const out: string[] = [];
    let endMarker: string | null = null;
    for (const line of cmd.split("\n")) {
        if (endMarker !== null) {
            if (line.trim() === endMarker) endMarker = null;
            continue;
        }
        out.push(line);
        const m = /<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/.exec(line);
        if (m) endMarker = m[1];
    }
    return out.join("\n");
}

/**
 * bash-parser 失败时的兜底: 按 && || ; | 换行 粗切, 取每段第一个"像命令"的词
 *   (heredoc / 复杂语法 bash-parser 会失败, 但摘要行仍该显示主要命令)
 */
function fallbackNames(cmd: string): string[] {
    const out: string[] = [];
    for (const seg of stripHeredocBodies(cmd).split(/\|\||&&|[;|\n]/)) {
        const t = seg.trim().replace(/^[({]+\s*/, "");
        if (!t) continue;
        const m = /^([A-Za-z0-9_./-]+)/.exec(t);
        if (!m) continue;
        // 跳过赋值开头(FOO=1 ...): 取等号后面的词
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
            const rest = t.slice(t.indexOf("=") + 1).trim();
            const mm = /^([A-Za-z0-9_./-]+)/.exec(rest);
            if (mm) out.push(RENAME[mm[1]] ?? mm[1]);
            continue;
        }
        const name = m[1];
        if (/^(fi|done|esac|then|else|elif|do|end)$/.test(name)) continue;
        out.push(RENAME[name] ?? name);
    }
    return [...new Set(out)];
}

/** 提取主体命令(去重保序 失败兜底粗提 不抛)*/
export async function extractCommands(cmd: string): Promise<string[]> {
    const hit = cache.get(cmd);
    if (hit) return hit;
    let result: string[];
    // 先剥掉 heredoc 正文再解析(正文会被 bash-parser 当成命令词, 且常导致语法错)
    const cleaned = stripHeredocBodies(cmd);
    try {
        const ast = await parseBash(cleaned);
        const out: string[] = [];
        walk(ast, out);
        result = [...new Set(out.filter(Boolean))];
    } catch (err) {
        // heredoc / 复杂语法解析失败是常态 → 不刷 warning, 走兜底
        log.debug(`命令解析失败, 走兜底: ${err instanceof Error ? err.message : String(err)}`);
        result = fallbackNames(cmd);
    }
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(cmd, result);
    return result;
}

/** 一条 bash 调用的摘要原料 */
export interface BashCall {
    callId: string;
    command: string;
}

/** 从历史消息里收集 bash 调用(重放后补摘要) */
export function bashCallsOfMessages(messages: ReplayMessage[]): BashCall[] {
    const out: BashCall[] = [];
    for (const m of messages) {
        if (!Array.isArray(m.content)) continue;
        for (const part of m.content) {
            if (!part || typeof part !== "object") continue;
            const p = part as { type?: unknown; name?: unknown; id?: unknown; arguments?: unknown };
            if (p.type !== "toolCall" || p.name !== "bash" || typeof p.id !== "string" || !p.id) continue;
            const args = p.arguments as { command?: unknown } | null | undefined;
            if (typeof args?.command === "string") out.push({ callId: p.id, command: args.command });
        }
    }
    return out;
}

/** 从快照里收集 bash 调用(webview 重建时 cmdCache 是空的 → 重推) */
export function bashCallsOfBubbles(bubbles: { blocks: SnapBlock[] }[]): BashCall[] {
    const out: BashCall[] = [];
    for (const b of bubbles) {
        for (const blk of b.blocks) {
            if (blk.type !== "tool" || blk.toolName !== "bash" || !blk.toolCallId) continue;
            const args = blk.args as { command?: unknown } | null | undefined;
            if (typeof args?.command === "string") out.push({ callId: blk.toolCallId, command: args.command });
        }
    }
    return out;
}

/** 批量解析并推 cmdSummary 给聊天页(宿主侧推, 前端只收字符串数组) */
export async function pushCmdSummaries(
    calls: BashCall[],
    post: (kind: "cmdSummary", payload: { callId: string; commands: string[] }) => void,
): Promise<void> {
    for (const c of calls) {
        const commands = await extractCommands(c.command);
        if (commands.length) post("cmdSummary", { callId: c.callId, commands });
    }
}
