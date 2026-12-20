/**
 * session-scan - 会话文件的"纯读取"工具(从 session-store.ts 拆出)
 *
 *   · 文件名解析(时间 / id)
 *   · 读头(首行 = session 元数据 → cwd)
 *   · 全文流式扫描(名字 / 异常 / 父会话 / 轮次) —— scanSessionFile
 *   · 并发限流
 */
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

/**
 * 文件名:2026-07-31T12-19-50-851Z_<uuid>.jsonl
 * 实测两种:毫秒前可能是 - 也可能是 .(不同 pi 版本 )
 */
export const FILE_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})[-.](\d{3})Z_([0-9a-f-]+)\.jsonl$/i;

/** 从文件名解析时间与 id(零 IO ) */
export function parseFileName(name: string): { createdAt: number; id: string } | undefined {
    const m = FILE_RE.exec(name);
    if (!m) return undefined;
    const iso =
        m[1].replace(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})$/, "$1T$2:$3:$4") +
        `.${m[2]}Z`;
    const ts = Date.parse(iso);
    return { createdAt: Number.isFinite(ts) ? ts : 0, id: m[3] };
}

// ────────────────────────────────────────────────────────────
//  文件读取小工具(只读头/尾,见文件头注释的 I/O 模型 )
// ────────────────────────────────────────────────────────────

/** 读文件头(首行 = {"type":"session", cwd, id, timestamp} ) */
async function readHead(file: string): Promise<string | undefined> {
    const fh = await fs.open(file, "r");
    try {
        const buf = Buffer.alloc(4096);
        const { bytesRead } = await fh.read(buf, 0, 4096, 0);
        return buf.subarray(0, bytesRead).toString("utf8").split("\n", 1)[0];
    } catch {
        return undefined;
    } finally {
        await fh.close();
    }
}

/** 从首行取 cwd */
export async function readCwd(file: string): Promise<string | undefined> {
    const head = await readHead(file);
    if (!head) return undefined;
    try {
        const rec = JSON.parse(head) as { type?: string; cwd?: unknown };
        if (rec?.type !== "session") return undefined;
        return typeof rec.cwd === "string" && rec.cwd ? rec.cwd : undefined;
    } catch {
        return undefined;
    }
}

/**
 * 扫一个会话文件:名字 / 异常 / 父会话 / 轮次(一遍流式读完)
 *
 * [为什么不再"只读尾巴 16KB"]
 *   session_info 是[追加]的, 但名字出现后对话还可能继续写很久 →
 *   session_info 离文件尾可以是 900KB / 5.4MB / 11MB(实测)
 *   ⇒ 尾巴法"名字明明有却读不到" → 界面退回显示会话 id(像一串乱码)
 *   ⇒ 改成与 pi 官方 buildSessionInfo 对齐:全文件流式读
 *
 * [为什么不另外再读一遍 countTurns]
 *   同一遍扫描顺手数了用户消息 → 一次 IO 拿全
 *
 * [名字语义:以[最后一个] session_info 为准, 包括"清空"](与 pi 官方一致)
 */
export async function scanSessionFile(file: string): Promise<{
    name?: string;
    broken?: string;
    parent?: string;
    turns: number;
}> {
    let headerSeen = false;
    let name: string | undefined;
    let parent: string | undefined;
    let broken: string | undefined;
    let turns = 0;

    const stream = createReadStream(file, { encoding: "utf8" });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    try {
        for await (const line of rl) {
            if (!line.trim()) continue;
            let rec: unknown;
            try {
                rec = JSON.parse(line);
            } catch {
                continue; // 半行 / 坏行 → 跳过
            }
            if (!isRecord(rec)) continue;
            const type = rec.type;

            if (!headerSeen) {
                if (type !== "session") {
                    broken = "首行不是 session 元数据(文件不完整?)";
                    break;
                }
                headerSeen = true;
                if (typeof rec.cwd !== "string" || !rec.cwd) {
                    broken = "首行缺 cwd";
                    break;
                }
                if (typeof rec.parentSession === "string" && rec.parentSession) {
                    parent = rec.parentSession;
                }
                continue;
            }

            if (type === "session_info") {
                const nm = typeof rec.name === "string" ? rec.name.trim() : "";
                name = nm || undefined; // 最新一条生效; 空 = 显式清空
            } else if (type === "message") {
                const msg = rec.message;
                if (isRecord(msg) && msg.role === "user") turns++;
            }
        }
    } catch {
        return { broken: "文件读不了(权限/损坏)", turns: 0 };
    } finally {
        rl.close();
        stream.destroy();
    }

    if (!headerSeen && !broken) broken = "首行不是 session 元数据(文件不完整?)";
    return { name, broken, parent, turns };
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === "object" && !Array.isArray(v);
}

/** 并发限流(避免一次开几百个文件句柄 ) */
export async function mapLimit<T, R>(
    items: T[],
    limit: number,
    fn: (item: T) => Promise<R>,
): Promise<R[]> {
    const out: R[] = new Array(items.length);
    let cursor = 0;
    await Promise.all(
        Array.from({ length: Math.min(limit, items.length) }, async () => {
            while (cursor < items.length) {
                const i = cursor++;
                out[i] = await fn(items[i]);
            }
        }),
    );
    return out;
}

/** 一条会话的元信息(界面列表用 ) */
export interface SessionInfo {
    path: string;
    id: string;
    /** 真实工作目录(来自 cwdMap 读不到则空串 → 界面显示"未知目录") */
    cwd: string;
    cwdKey: string;
    createdAt: number;
    /** 会话名(只有刷新过才有 ) */
    name?: string;
    /** 异常原因(刷新时检测出来 前端标红且禁止切换 ) */
    broken?: string;
    /**
     * 轮次(用户消息条数 - 只有刷新过才有 )
     *
     * [为什么不能按文件大小估?]实测单条消息大小差异极大
     *   问“你好” ≈ 200B / read 一个大文件的 toolResult ≈ 2MB
     *   → 同样 10 轮:纯聊天 2KB vs 带读文件 2MB(差 1000 倍 )
     *   → 只能[真的数行](但只需数 \n,不解析 JSON,很快 )
     */
    turns?: number;
    /**
     * 父会话路径(B24)- fork / clone 出来的会话会带它
     *
     * [它从哪来?]会话文件[首行的 parentSession 字段]
     *   实测:clone/fork 生成的会话 header:
     *     { type:"session", id, timestamp, cwd, parentSession: "/.../xxx.jsonl" }
     *   顺便读首行就拿得到 (我们本来就要读首行验文件 )
     *
     * [用途]会话面板把它渲染成[缩进的分支](把分支放主的下面 )
     */
    parent?: string;
}

/** 从会话文件路径里取短 id(文件名 …_<uuid>.jsonl → uuid 前 8 位) */
export function shortIdOf(file: string): string {
    const base = file.split(/[/\\]/).pop() ?? "";
    const m = /_([0-9a-f-]{6,})\.jsonl$/i.exec(base);
    return m ? m[1].slice(0, 8) : base.replace(/\.jsonl$/i, "").slice(0, 12);
}
