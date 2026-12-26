/**
 * session-store - 会话的发现层:两级 I/O 模型(用户定的 )
 *
 * [背景:为什么必须分两级?]
 *   列表要两类信息,成本差得远
 *     · 「有哪些会话」→ readdir 一次全拿到 文件名里还有时间戳/id
 *       → 便宜到可以每次打开面板都扫
 *     · 「会话名字」  → 只能[读文件末尾](session_info 是追加的 )
 *       → 80 个文件就是 240 次 syscall 不能每次扫
 *
 * [两级模型]
 *   ① 条目层(自动 ):打开面板 → readdir → 与缓存比对差异 → 增删条目
 *      零内容 IO 随便调
 *   ② 内容层(手动 ):点[刷新]→ 才读文件补名字 / 标异常
 *      维护边界 = 用户点刷新的那一刻 (文件内部改了但没刷新 → 显示旧名字 )
 *
 * [持久化]统一存在 globalState 的[一个 JSON]里
 *   {
 *     cwdMap: 目录名 → 真实 cwd      (目录名有损 → 只能读文件头补 一次性 )
 *     files:  path  → { name?, broken?, checked? }
 *   }
 *
 * [cwd 的特殊性]它[无法从目录名反推](有损 )→ 只能读文件
 *   但好在[一个目录只需读 1 个文件](同目录 cwd 必然相同 )
 *   而且只对[新目录]读 → 一次性成本 之后恒为 0
 */
import fs from "node:fs/promises";
import path from "node:path";
import * as vscode from "vscode";
import { currentAgentDir } from "./paths.js";
import { compactHome } from "../utils/paths.js";
import { createVSLogger } from "../logger.js";

const log = createVSLogger("session-store")


/** 持久化形状 */
interface StoreData {
    /** 目录名 → 真实 cwd(空/缺 = 待补 ) */
    cwdMap: Record<string, string>;
    /** 文件路径 → 内容信息(只有刷新过才有 name/broken/turns/parent ) */
    files: Record<string, { name?: string; broken?: string; turns?: number; parent?: string }>;
}

const STORE_KEY = "pi-bridge.sessionStore";
const MAX_SESSIONS = 300;

import {
    FILE_RE,
    parseFileName,
    readCwd,
    scanSessionFile,
    mapLimit,
    type SessionInfo,
} from "./session-scan.js";

export type { SessionInfo } from "./session-scan.js";

// ────────────────────────────────────────────────────────────
//  SessionStore
// ────────────────────────────────────────────────────────────

export class SessionStore {
    private data: StoreData;

    constructor(private readonly context: vscode.ExtensionContext) {
        const saved = context.globalState.get<StoreData>(STORE_KEY);
        this.data = {
            cwdMap: saved?.cwdMap ?? {},
            files: saved?.files ?? {},
        };
    }

    /**
     * 会话根目录(B24 变量化 )
     *
     * [为什么不再是硬编码?]
     *   pi 的 settings.json 里有个 sessionDir 改了它 pi 就把会话写别处
     *   我们若还写死 ~/.pi/agent/sessions → 列表全空 (用户报的隐患 )
     *   (用户原话:"我有概率会出错,不是有概率是一定会出错")
     *
     * 值由 SessionController 在激活/刷新时用 resolveSessionRoot() 设置
     * 优先级:CLI --session-dir > 环境变量 > settings.sessionDir > 默认
     */
    private sessionRoot: string | null = null;

    /** 由外部注入(B24 )- 通常来自 settings.json 的 sessionDir */
    setRoot(dir: string): void {
        this.sessionRoot = dir;
        log.info(`会话根目录 → ${dir}`);
    }

    private root(): string {
        return this.sessionRoot ?? path.join(currentAgentDir(), "sessions");
    }

    /**
     * B42:额外扫描的会话目录(用户配置 只读)
     *
     * [为什么要它]
     *   pi 的 sessionDir 是[一个值同时管读和写]⇒ 不该让用户乱改(会数据分裂 )
     *   但用户也可能"会话散落在多处"(从别的机器拷来的 / 旧目录)
     *   ⇒ 用这个[只读探测列表]解决:多看几个地方 但不碰 pi 的行为
     */
    private extraDirs: string[] = [];

    /**
     * B46:待生效的会话参数(纯变量 不持久化 不碰 pi)
     *
     * [它是什么]
     *   用户点了会话列表 ⇒ 我们[只改这个值]跟 cwd 是同一类东西
     *   它在该生效的时刻生效 - [用户真的发 prompt 时](见 main.ts 的 applyPendingSession )
     *
     * [为什么不是"当前会话"]
     *   因为"当前会话"是 pi 的概念(它有自己的 sessionFile )
     *   而我们这里记的是[用户想看/想切到]的那个 两者在发消息前可以不同
     */
    private pendingSession: string | null = null;

    /**
     * B46:正在渲染的会话文件(压缩重放要用它 零子进程 )
     *   来源:每次 replay 的入参(那是渲染的唯一源头 )
     *   不是"问 pi 要"的 也不是"猜"的
     */
    private renderedFile: string | null = null;

    setPendingSession(file: string | null): void {
        this.pendingSession = file;
    }

    getPendingSession(): string | null {
        return this.pendingSession;
    }

    setRenderedFile(file: string | null): void {
        this.renderedFile = file;
    }

    /** 拿不到就返回 null 调用方[不要]为了它去请求 pi */
    getRenderedFile(): string | null {
        return this.renderedFile;
    }

    setExtraDirs(dirs: string[]): void {
        this.extraDirs = dirs.filter((d) => typeof d === "string" && d.trim()).map((d) => d.trim());
        if (this.extraDirs.length) log.info(`额外会话目录:${this.extraDirs.join(", ")}`);
    }

    /** 给人看的根目录说明(空列表时告诉用户"我在哪儿找过")*/
    describeRoots(): string {
        return this.roots().map((r) => compactHome(r)).join(" ");
    }

    /** 要扫描的全部根目录(主 + 额外 去重)*/
    private roots(): string[] {
        const all = [this.root(), ...this.extraDirs];
        return [...new Set(all.map((d) => path.resolve(d)))];
    }

    private async persist(): Promise<void> {
        await this.context.globalState.update(STORE_KEY, this.data);
    }

    /**
     * 第一级:只扫文件名 → 条目(零内容 IO )
     *
     * 每次打开面板都可以调 便宜
     * 名字/异常状态[只从缓存读](要新的就点刷新 )
     */
    async listEntries(): Promise<SessionInfo[]> {
        // B42:扫[主目录 + 额外探测目录]
        //   cwdMap / cwdKey 的键用[完整目录路径]不再用目录名
        //     (不同根下可能有同名目录 用名字会互相覆盖 )
        const roots = this.roots();
        const pairs: { root: string; dir: string; full: string }[] = [];
        for (const root of roots) {
            let dirs: string[];
            try {
                dirs = (await fs.readdir(root, { withFileTypes: true }))
                    .filter((d) => d.isDirectory())
                    .map((d) => String(d.name));
            } catch {
                // 主目录读不到要报(那是"前提"之一)额外目录读不到就算了(用户随手配的)
                if (root === this.root()) log.error(`[sessions] 读不到会话目录: ${root}`);
                else log.debug(`[sessions] 额外目录读不到(忽略): ${root}`);
                continue;
            }
            for (const dir of dirs) pairs.push({ root, dir, full: path.join(root, dir) });
        }

        // ① 补 cwd(只对新目录;一个目录读 1 次 )
        const needCwd = pairs.filter((p) => !this.data.cwdMap[p.full]);
        let cwdAdded = 0;
        if (needCwd.length) {
            const found = await mapLimit(needCwd, 8, async (p) => {
                let names: string[];
                try {
                    names = (await fs.readdir(p.full)).map((n) => String(n));
                } catch {
                    return null;
                }
                const any = names.find((n) => FILE_RE.test(n));
                if (!any) return null; // 空目录 → 不写映射
                const cwd = await readCwd(path.join(p.full, any));
                return cwd ? ([p.full, cwd] as const) : null;
            });
            for (const item of found) {
                if (!item) continue;
                this.data.cwdMap[item[0]] = item[1];
                cwdAdded++;
            }
            if (cwdAdded) await this.persist();
        }

        // ② 扫文件名 → 条目(零内容 IO )
        const out: SessionInfo[] = [];
        for (const p of pairs) {
            if (out.length >= MAX_SESSIONS) break;
            let names: string[];
            try {
                names = (await fs.readdir(p.full)).map((n) => String(n));
            } catch {
                continue;
            }
            for (const name of names) {
                if (out.length >= MAX_SESSIONS) break;
                const file = path.join(p.full, name);
                const parsed = parseFileName(name);
                const cached = this.data.files[file];

                if (!parsed) {
                    // 文件名不识认 → 仍列出(标异常 便于排查)
                    out.push({
                        path: file,
                        id: name.replace(/\.jsonl$/i, ""),
                        cwd: this.data.cwdMap[p.full] ?? "",
                        cwdKey: p.full,
                        createdAt: 0,
                        broken: cached?.broken ?? "文件名格式不识认(无法解析时间/id)",
                    });
                    continue;
                }
                out.push({
                    path: file,
                    id: parsed.id,
                    cwd: this.data.cwdMap[p.full] ?? "",
                    cwdKey: p.full,
                    createdAt: parsed.createdAt,
                    // 只从缓存取(要新名字/轮次请点刷新 )
                    name: cached?.name,
                    broken: cached?.broken,
                    turns: cached?.turns,
                    parent: cached?.parent, // 父会话(B24 fork 树用 )
                });
            }
        }

        // ③ 清理缓存里[已经不存在的文件](防止无限膨胀 )
        const alive = new Set(out.map((s) => s.path));
        let cleaned = 0;
        for (const k of Object.keys(this.data.files)) {
            if (!alive.has(k)) {
                delete this.data.files[k];
                cleaned++;
            }
        }
        if (cleaned) await this.persist();

        out.sort((a, b) => b.createdAt - a.createdAt);
        log.info(
            `[sessions] 条目 ${out.length} 个(根目录 ${roots.length} 个 / 补 cwd ${cwdAdded} / 清理 ${cleaned})` +
            `零内容 IO `,
        );
        return out;
    }

    /**
     * 手动更新某个会话的[名字缓存](改名后调 )
     *
     * [为什么不一全量刷新?](用户定的 )
     *   改名是[我们自己发起的]→ 结果我们知道
     *   重读 80 个文件就为了刷新一个名字 → 浪费
     *   → 直接写缓存 刷新按钮留给“后端其它行为改了文件”的情况
     */
    async setName(path: string, name: string): Promise<void> {
        this.data.files[path] = { ...(this.data.files[path] ?? {}), name };
        await this.persist();
    }

    /**
     * 取当前会话文件(改名时要知道改哪个 )
     * 它不缓存 sessionFile - 直接让调用方问 pi(get_state )
     */
    async findName(path: string): Promise<string | undefined> {
        return this.data.files[path]?.name;
    }

    /**
     * 第二级:手动刷新 - [全量]读文件补名字 / 标异常(唯一的内容 IO )
     *
     * [为什么必须是全量,不能增量?](用户点清楚的 )
     *   会话名是[后来才可能出现]的:
     *     · 一个会话可能开了很久都没名字
     *     · 后来 pi 追加了 session_info → 名字才出现
     *   如果做“已读过就跳过”的增量
     *     → 那批“当时没名字”的会话永远看不到新名字
     *   → 所以每次刷新都[重读全部](代价:80 文件 × 读头尾 ≈ 几十毫秒 可接受)
     *
     * 维护边界 = 用户点[刷新]的那一刻
     * @returns 统计(好在界面/日志里给个反馈 )
     */
    async refresh(): Promise<{ total: number; named: number; broken: number }> {
        const entries = await this.listEntries();
        const files = entries.map((e) => e.path);

        const results = await mapLimit(files, 8, async (file) => {
            const r = await scanSessionFile(file);
            return [file, {
                name: r.name,
                broken: r.broken,
                parent: r.parent,
                turns: r.broken ? 0 : r.turns,
            }] as const;
        });

        let named = 0;
        let broken = 0;
        for (const [file, r] of results) {
            this.data.files[file] = r;
            if (r.name) named++;
            if (r.broken) broken++;
        }
        await this.persist();

        log.info(
            `[sessions] 刷新完成:${files.length} 个文件 / ${named} 有名字 / ${broken} 异常`,
        );
        return { total: files.length, named, broken };
    }

    /**
     * B42:从"读全文"的结果回写缓存(渲染时顺便做 零额外 I/O)
     *
     * [为什么要有它]
     *   refresh() 为了快只读[尾部 16KB]找名字 假设"名字在最后"
     *   但真相是:改名后又聊了很多 ⇒ 名字被推出 16KB ⇒ 读不到
     *   而我们[打开会话本来就要读整个文件](渲染)⇒ 顺手把名字拿回来
     *     ⇒ 打开过的会话名字一定准 越用越准
     */
    updateFromFullRead(file: string, meta: { name?: string; turns?: number; parent?: string }): void {
        const cur = this.data.files[file];
        const next = { ...(cur ?? {}) };
        let changed = false;
        // 文件里没有名字(或被清空)→ 缓存也要清掉, 不能留着旧名字
        const nm = meta.name && meta.name.trim() ? meta.name.trim() : undefined;
        if (nm !== next.name) {
            if (nm === undefined) delete next.name;
            else next.name = nm;
            changed = true;
        }
        if (typeof meta.turns === "number" && meta.turns !== next.turns) {
            next.turns = meta.turns;
            changed = true;
        }
        if (meta.parent && meta.parent !== next.parent) {
            next.parent = meta.parent;
            changed = true;
        }
        if (!changed) return;
        this.data.files[file] = next;
        void this.persist();
        log.info(`[sessions] 读全文补全元信息:${path.basename(file)} name=${next.name ?? "-"}`);
    }
}
