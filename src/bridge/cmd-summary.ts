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
const parseBash = require("bash-parser") as (src: string, options?: { insertLOC?: boolean }) => Promise<unknown>;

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

interface LocPoint {
    char?: unknown;
}
interface LocRange {
    start?: LocPoint;
    end?: LocPoint;
}
interface BashNode extends Node {
    loc?: LocRange;
    op?: unknown;
    left?: unknown;
    right?: unknown;
    commands?: unknown;
}

/** bash-parser 的 loc.end.char 是包含式末尾；转成 slice 用的 exclusive end */
function nodeRange(node: unknown): { start: number; end: number } | null {
    if (!node || typeof node !== "object") return null;
    const loc = (node as BashNode).loc;
    const start = loc?.start?.char;
    const end = loc?.end?.char;
    if (typeof start !== "number" || typeof end !== "number") return null;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) return null;
    return { start, end: end + 1 };
}

function rawCommandLines(cmd: string): string[] {
    const normalized = cmd.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
    return normalized ? normalized.split("\n") : [];
}

function collectNodeLines(src: string, node: unknown): string[] {
    if (!node || typeof node !== "object") return [];
    const n = node as BashNode;
    if (n.type === "LogicalExpression" && n.left !== undefined && n.right !== undefined) {
        const left = collectNodeLines(src, n.left);
        const right = collectNodeLines(src, n.right);
        if (left.length && right.length) {
            const op = n.op === "or" ? "||" : n.op === "and" ? "&&" : "&&";
            left[left.length - 1] = `${left[left.length - 1]} ${op}`;
            return [...left, ...right];
        }
    }
    if (n.type === "Pipeline" && Array.isArray(n.commands)) {
        // 管道是一整条数据流：串在同一行，不拆句
        const parts: string[] = [];
        for (const child of n.commands) {
            const lines = collectNodeLines(src, child);
            if (lines.length) parts.push(lines.join(" "));
        }
        return parts.length ? [parts.join(" | ")] : [];
    }
    const range = nodeRange(n);
    if (!range) return [];
    const raw = src.slice(range.start, range.end).trim();
    if (!raw) return [];
    return raw
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line.trim().length > 0);
}

/** 用 AST 的 char loc 把命令切成逐句展示行（复合语句/异常语法保留原样） */
function splitAstLines(src: string, ast: unknown): string[] {
    if (!ast || typeof ast !== "object") return [];
    const script = ast as BashNode;
    const nodes = Array.isArray(script.commands) ? script.commands : [];
    if (!nodes.length) return [];
    const out: string[] = [];
    let prevEnd: number | null = null;
    for (const node of nodes) {
        const lines = collectNodeLines(src, node);
        if (!lines.length) continue;
        const range = nodeRange(node);
        if (prevEnd !== null && range && out.length) {
            const gap = src.slice(prevEnd, range.start).trim();
            if (gap.includes(";")) {
                // 保留分号原意，只做换行展示（不删符号、不额外加空行）
                out[out.length - 1] += ";";
            } else if (gap.endsWith("&")) {
                out[out.length - 1] += " &";
            }
        }
        out.push(...lines);
        if (range) prevEnd = range.end;
    }
    return out;
}

/** 解析结果缓存(同一命令反复重算没意义; 重放/重建时会重复问) */
interface CommandParseResult {
    commands: string[];
    commandLines: string[];
}
const cache = new Map<string, CommandParseResult>();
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

async function parseCommand(cmd: string): Promise<CommandParseResult> {
    const hit = cache.get(cmd);
    if (hit) return hit;
    let result: CommandParseResult;
    const stripped = stripHeredocBodies(cmd);
    if (stripped !== cmd) {
        // heredoc 正文不能被当成 shell 命令；命令摘要走去正文兜底，展示行保留原始换行
        result = { commands: fallbackNames(cmd), commandLines: rawCommandLines(cmd) };
    } else {
        try {
            const ast = await parseBash(cmd, { insertLOC: true });
            const out: string[] = [];
            walk(ast, out);
            const commands = [...new Set(out.filter(Boolean))];
            const split = splitAstLines(cmd, ast);
            result = {
                commands,
                commandLines: split.length ? split : rawCommandLines(cmd),
            };
        } catch (err) {
            // 复杂语法解析失败是常态 → 不刷 warning, 走兜底
            log.debug(`命令解析失败, 走兜底: ${err instanceof Error ? err.message : String(err)}`);
            result = { commands: fallbackNames(cmd), commandLines: rawCommandLines(cmd) };
        }
    }
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(cmd, result);
    return result;
}

/** 提取主体命令(去重保序 失败兜底粗提 不抛)*/
export async function extractCommands(cmd: string): Promise<string[]> {
    return (await parseCommand(cmd)).commands;
}

/** 提取逐句展示行（AST loc 切片；失败时退回原始换行切分） */
export async function extractCommandLines(cmd: string): Promise<string[]> {
    return (await parseCommand(cmd)).commandLines;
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
    post: (kind: "cmdSummary", payload: { callId: string; commands: string[]; commandLines?: string[] }) => void,
): Promise<void> {
    for (const c of calls) {
        const info = await parseCommand(c.command);
        if (info.commands.length || info.commandLines.length) {
            post("cmdSummary", {
                callId: c.callId,
                commands: info.commands,
                commandLines: info.commandLines,
            });
        }
    }
}
