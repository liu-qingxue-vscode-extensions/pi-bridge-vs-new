/**
 * session-file - B42:直接读 pi 的会话文件(jsonl),不经子进程
 *
 * [为什么要它]
 *   原先渲染历史要问 pi(get_messages RPC ⇒ 拉起子进程)
 *   但实测发现:**pi 也只是把会话文件里的东西传一遍**
 *     · 会话文件是 append-only 的事件流(每行一个 JSON)
 *     · 里面的 type="message" 记录,其 `.message` 字段与 get_messages 的返回[同构]
 *   ⇒ 那我们自己读就行 打开/切会话不必启动 pi (真懒加载)
 *
 * [会话文件长什么样](实测 1516 行的事件流)
 *   type=message                ← 消息本体(.message 里是 role/content/...)
 *   type=model_change           ← 模型切换点(顶栏用)
 *   type=session_info           ← 会话名(顶栏用)
 *   type=thinking_level_change  ← 思考级别变化
 *   type=custom / custom_message / context_edit / compaction / session
 *   每条都有 parentId ⇒ 是棵树(分叉功能的数据源 暂未用)
 *
 * [为什么不直接读 pi 的 SDK]
 *   本文件[零依赖](只有 node:fs)⇒ 可以被 Node 脚本直接测(见 scripts/check-session-file.mjs)
 */

import { readFileSync } from "node:fs";
import type { CompactionInfo, ReplayMessage } from "./replay.js";
import type { SessionUsage } from "../../pub-type/backend-chat-msg/snapshot.js";

/** 从会话文件里抽取的"当前状态"(事件流里最后一处变化生效)*/
export interface SessionLiveState {
    /** 模型(来自最后一条 assistant 消息或 model_change)*/
    model?: string;
    provider?: string;
    /** 思考级别 */
    thinkingLevel?: string;
    /** 会话显示名(session_info)*/
    name?: string;
    /** 工作目录(文件头 session 记录里)*/
    cwd?: string;
    /** 记录条数(诊断用)*/
    records: number;
}

export interface SessionFileData {
    /** 消息数组 - 与 get_messages 的返回[同构]可直接喂 messagesToPatches */
    messages: ReplayMessage[];
    live: SessionLiveState;
    /** 本会话活跃路径累计用量（含压缩 / 工具结果 / usage 条目） */
    usage: SessionUsage;
}

/** 一条已读入的条目(裁剪需要按 id 定位 所以不能边读边丢) */
interface Entry {
    id?: string;
    parentId?: string | null;
    kind: "message" | "compaction" | "meta";
    /** kind=message */
    msg?: ReplayMessage;
    /** kind=compaction */
    comp?: CompactionInfo;
    /** kind=compaction:保留起点(第一条不压的条目 id) */
    firstKeptEntryId?: string;
    /** 活状态(来自 model_change / thinking_level_change / assistant 消息) */
    model?: string;
    provider?: string;
    thinkingLevel?: string;
    /** compaction / branch_summary / usage 条目上的 usage */
    usage?: unknown;
}

function numOf(obj: object, key: string): number {
    const d = Object.getOwnPropertyDescriptor(obj, key);
    return d && typeof d.value === "number" && Number.isFinite(d.value) ? Math.max(0, d.value) : 0;
}

export function emptySessionUsage(): SessionUsage {
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 };
}

/** 累加一条真实 usage（assistant / toolResult / compaction / branch_summary / usage 条目） */
function addUsageTotals(totals: SessionUsage, raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    totals.input += numOf(raw, "input");
    totals.output += numOf(raw, "output");
    totals.cacheRead += numOf(raw, "cacheRead");
    totals.cacheWrite += numOf(raw, "cacheWrite");
    const cost = Object.getOwnPropertyDescriptor(raw, "cost")?.value;
    if (cost && typeof cost === "object") totals.cost += numOf(cost, "total");
}

/** 沿活跃路径累计整个会话的 usage（压缩条目的 usage 也计入；不受压缩裁剪影响） */
function sumUsageTotals(path: Entry[]): SessionUsage {
    const out = emptySessionUsage();
    for (const e of path) {
        if (e.kind === "message" && e.msg) {
            const role = e.msg.role;
            // 与 pi getSessionStats 口径一致：assistant + toolResult 的 usage
            if (role === "assistant" || role === "toolResult") addUsageTotals(out, e.msg.usage);
        }
        if (e.usage !== undefined) addUsageTotals(out, e.usage);
    }
    out.totalTokens = out.input + out.output + out.cacheRead + out.cacheWrite;
    return out;
}

/**
 * 活跃路径: 会话文件是棵树(parentId 链), 只有从[当前叶子]往根的那一串
 * 才是 pi 实际看到的上下文(被重走/丢弃的分支还在文件里但不算数)
 *   · 叶子 = 最后一条带 id 的记录(pi 的 leafId 语义; 尾部无 id 的 session_info 不算)
 *   · 老文件没有 parentId 链 → 回落线性(与旧行为一致)
 */
function activePath(entries: Entry[]): Entry[] {
    const withId = entries.filter((e): e is Entry & { id: string } => typeof e.id === "string");
    if (withId.length === 0) return entries;
    const hasParentLink = withId.some((e) => typeof e.parentId === "string" && e.parentId);
    if (!hasParentLink) return entries;
    const byId = new Map<string, Entry & { id: string }>();
    for (const e of withId) byId.set(e.id, e);
    const path: Entry[] = [];
    const seen = new Set<string>();
    let cur: Entry | undefined = withId[withId.length - 1];
    while (cur) {
        if (cur.id) {
            if (seen.has(cur.id)) break;
            seen.add(cur.id);
        }
        path.push(cur);
        const pid: string | null | undefined = cur.parentId;
        const next: Entry | undefined = typeof pid === "string" && pid ? byId.get(pid) : undefined;
        cur = next;
    }
    path.reverse();
    return path;
}

/** 活跃路径上[最新]那个压缩条目的下标(没有 → -1) */
function latestCompactionIndex(path: Entry[]): number {
    for (let i = path.length - 1; i >= 0; i--) {
        const e = path[i];
        if (e.kind === "compaction" && e.comp) return i;
    }
    return -1;
}

/**
 * 保留起点在路径上的下标
 *   ⚠️ 必须用[全量条目]找 id: firstKeptEntryId 可能指向 model_change /
 *      thinking_level_change 这类没有消息正文的元数据条目(pi 的 findCutPoint 会)
 *   · 找不到 / 位置异常 → 返回 -1 ⇒ 调用方安全回落(宁可多显示, 不丢内容)
 */
function boundaryIndex(path: Entry[], comp: Entry, compIdx: number): number {
    if (!comp.firstKeptEntryId) return -1;
    const at = path.findIndex((e) => e.id === comp.firstKeptEntryId);
    return at >= 0 && at < compIdx ? at : -1;
}

/**
 * B46:压缩裁剪(与 pi 的 buildContextEntries 语义对齐)
 *   · 只看[最新那个] compaction(老的贡献为空 等于不存在)
 *   · 保留范围 = [firstKeptEntryId ... 末尾](compaction 自己变成最前那条摘要)
 *   每次压缩的输入 = 上一次的摘要 + 新增对话 ⇒ 老摘要[已被吸收]进新摘要
 *
 * 安全原则:指针找不到 ⇒ 从 0 开始 ⇒ 宁可多显示也不丢内容
 */
function applyCompaction(path: Entry[]): ReplayMessage[] {
    const compIdx = latestCompactionIndex(path);
    if (compIdx < 0) {
        return path.filter((e) => e.kind === "message" && e.msg).flatMap((e) => (e.msg ? [e.msg] : []));
    }
    const comp = path[compIdx];
    // 压缩气泡排在最前(它代表"这之前的一切")
    const out: ReplayMessage[] = [{ role: "__compaction", compaction: comp.comp }];
    const at = boundaryIndex(path, comp, compIdx);
    const start = at >= 0 ? at : 0;
    for (let i = start; i < path.length; i++) {
        if (i === compIdx) continue; // 摘要已排最前
        const e = path[i];
        if (e.kind === "message" && e.msg) out.push(e.msg);
    }
    return out;
}

/**
 * B45:完整历史(raw)模式 - 放出全部真实消息, 标注"哪些已经被压掉了"
 *   边界 = 最新压缩的 firstKeptEntryId; 它之前的条目标 compacted:true
 *   (没有压缩 ⇒ 全都不算已压缩)
 *
 * 注意: 完整历史里[不渲染压缩摘要气泡]—— 摘要不是对话消息, 只是 pi 压缩后的
 * 上下文替代品; 旧消息本身已经完整显示在这里, 再插一个摘要只会重复/错位
 */
function rawMessages(path: Entry[]): ReplayMessage[] {
    const compIdx = latestCompactionIndex(path);
    let boundary = 0;
    if (compIdx >= 0) {
        const at = boundaryIndex(path, path[compIdx], compIdx);
        boundary = at >= 0 ? at : 0;
    }
    const all: ReplayMessage[] = [];
    for (let i = 0; i < path.length; i++) {
        const e = path[i];
        if (e.kind === "compaction") continue; // 完整历史跳过压缩摘要条目
        if (e.kind !== "message" || !e.msg) continue;
        const compacted = i < boundary;
        // 不污染原对象(它可能被别处引用) ⇒ 浅拷贝加标记
        all.push(compacted ? { ...e.msg, compacted: true } : e.msg);
    }
    return all;
}

/**
 * 读一个会话文件 ⇒ 可直接喂 messagesToPatches 的消息列表
 * 宽松:坏行跳过(会话文件是 append-only 进程被杀时可能留半行)
 */
export interface ReadOptions {
    /**
     * B47:不裁剪压缩 ⇒ 返回[全部]消息(含已被压缩掉的部分)
     *
     * [默认 false(裁剪)]渲染的是"pi 实际看到的上下文"
     * [true(raw)]给"完整历史"面板用 - 那里要看[全部发生过的事]
     */
    raw?: boolean;
}

export function readSessionFile(filePath: string, opts?: ReadOptions): SessionFileData {
    const live: SessionLiveState = { records: 0 };
    /** 先按[文件顺序]收下全部条目(裁剪/找路径要看 id 所以不能边读边丢) */
    const entries: Entry[] = [];
    /** 无 id 的 session_info(改名)单独记: 最新一条生效 */
    let latestName: string | undefined;

    let raw: string;
    try {
        raw = readFileSync(filePath, "utf-8");
    } catch {
        return { messages: [], live, usage: emptySessionUsage() };
    }

    for (const line of raw.split("\n")) {
        const t = line.trim();
        if (!t) continue;
        let rec: Record<string, unknown>;
        try {
            rec = JSON.parse(t) as Record<string, unknown>;
        } catch {
            continue; // 半行 / 坏行 ⇒ 跳过
        }
        live.records++;
        const type = rec.type;
        const id = typeof rec.id === "string" ? rec.id : undefined;
        const parentId =
            typeof rec.parentId === "string" || rec.parentId === null ? rec.parentId : undefined;

        if (type === "message") {
            const m = rec.message;
            if (m && typeof m === "object") {
                const msg = m as ReplayMessage;
                const mm = m as {
                    role?: unknown;
                    model?: unknown;
                    provider?: unknown;
                    thinkingLevel?: unknown;
                };
                if (id) msg.entryId = id;
                if (typeof mm.provider === "string") msg.provider = mm.provider;
                entries.push({
                    id,
                    parentId,
                    kind: "message",
                    msg,
                    model: mm.role === "assistant" && typeof mm.model === "string" ? mm.model : undefined,
                    provider: mm.role === "assistant" && typeof mm.provider === "string" ? mm.provider : undefined,
                    thinkingLevel:
                        mm.role === "assistant" && typeof mm.thinkingLevel === "string"
                            ? mm.thinkingLevel
                            : undefined,
                });
            } else if (id) {
                // 畸形消息也要占位(否则 parentId 链会断)
                entries.push({ id, parentId, kind: "meta" });
            }
            continue;
        }

        // ── 自定义消息(扩展 sendMessage 注入):参与路径/压缩边界, 也会进重放 ──
        if (type === "custom_message") {
            entries.push({
                id,
                parentId,
                kind: "message",
                msg: {
                    role: "custom",
                    customType: typeof rec.customType === "string" && rec.customType ? rec.customType : "custom",
                    content: rec.content,
                    display: typeof rec.display === "boolean" ? rec.display : true,
                    timestamp: typeof rec.timestamp === "string" ? rec.timestamp : undefined,
                    ...(rec.details !== undefined ? { details: rec.details } : {}),
                    entryId: id,
                },
            });
            continue;
        }

        // ── 压缩条目(B46):摘要 + 保留起点 它决定"哪些历史不渲染" */
        if (type === "compaction") {
            if (typeof rec.summary === "string" && rec.summary) {
                entries.push({
                    id,
                    parentId,
                    kind: "compaction",
                    firstKeptEntryId: typeof rec.firstKeptEntryId === "string" ? rec.firstKeptEntryId : undefined,
                    usage: rec.usage,
                    comp: {
                        summary: rec.summary,
                        tokensBefore: typeof rec.tokensBefore === "number" ? rec.tokensBefore : undefined,
                        time: typeof rec.timestamp === "string" ? rec.timestamp : undefined,
                    },
                });
            } else if (id || rec.usage !== undefined) {
                entries.push({ id, parentId, kind: "meta", usage: rec.usage });
            }
            continue;
        }

        // 压缩/分支摘要/缓存预热等条目：不参与消息渲染，但 usage 要计入会话累计
        if (type === "branch_summary" || type === "usage") {
            if (id || rec.usage !== undefined) {
                entries.push({ id, parentId, kind: "meta", usage: rec.usage });
            }
            continue;
        }

        // ── 其余记录: session_info / 带 id 的元数据 ──
        if (type === "session_info") {
            const nm = typeof rec.name === "string" ? rec.name.trim() : "";
            latestName = nm || undefined;
            // ⚠️ 新版 pi 的 session_info 也带 id/parentId(会插在消息链中间!)
            //   漏掉它 ⇒ parentId 链在这里断掉 ⇒ activePath 从它之后开始 ⇒ 开头历史丢失
            if (id) entries.push({ id, parentId, kind: "meta" });
            continue;
        }
        if (type === "session") {
            if (typeof rec.cwd === "string") live.cwd = rec.cwd;
            continue;
        }
        if (!id) continue; // 其它无 id 记录不参与路径
        const e: Entry = { id, parentId, kind: "meta" };
        if (type === "model_change") {
            if (typeof rec.modelId === "string") e.model = rec.modelId;
            if (typeof rec.provider === "string") e.provider = rec.provider;
        } else if (type === "thinking_level_change") {
            if (typeof rec.thinkingLevel === "string") e.thinkingLevel = rec.thinkingLevel;
        }
        entries.push(e);
    }

    const path = activePath(entries);

    // 活状态(模型/思考): 只跟[活跃路径]走(被丢弃分支的切换不算数)
    for (const e of path) {
        if (e.model !== undefined) live.model = e.model;
        if (e.provider !== undefined) live.provider = e.provider;
        if (e.thinkingLevel !== undefined) live.thinkingLevel = e.thinkingLevel;
    }
    if (latestName !== undefined) live.name = latestName;

    return { messages: opts?.raw ? rawMessages(path) : applyCompaction(path), live, usage: sumUsageTotals(path) };
}
