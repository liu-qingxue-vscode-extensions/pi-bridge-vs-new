/**
 * client - pi 子进程的唯一一层(生命周期 + 传输 + 事件流)
 *
 * [为什么只有一层]
 *   之前分成 rpc-client(搬运)与 client(业务)两个类:
 *   接口几乎一模一样,一个收完数据马上转手给另一个,状态还各管一半
 *   ⇒ 合并成 PiClient。谁想知道 pi 发生了什么,只认这一个类。
 *
 * [三条规则]
 *   1. 状态只放"事实": proc / ready / lastErr
 *      (没有 timer / resolve / reject 挂在状态对象上)
 *   2. 一个事实只有一个写入者
 *      · proc    : boot() 写 | stopProc()/onDead() 清
 *      · ready   : start() 写 | stopProc()/onDead()/失败回调 清
 *      · lastErr : 启动失败 / onDead 写,启动成功清
 *   3. 启动握手 = 一次普通请求
 *      get_state 走同一张等待表 → stdout 解析器里没有 "starting" 分支
 *
 * [事件只有一个出口]
 *   onEvent(handler: PiAllEventHandler) —— 协议事件(stdOutEvent)与本地事件
 *   (stderr / 退出 / 非 JSON 行)在同一条流里 = pub-type 的 PiAllEvent。
 *   不再有 onStderr 之类的分口回调。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

import type {
    PiAllEvent,
    PiAllEventHandler,
    RpcCommand,
    RpcExtensionUIResponse,
    RpcResponse,
    stdOutEvent,
} from "../types/pi-type.js";
import type { PiLocalEvent } from "../../pub-type/pi-event.js";
import { createVSLogger, type Logger } from "../logger.js";
import type { PiStartErr, PiQuit, PiProc } from "./start-err.js";
import { vsSettings } from "../vs-settings.js";
import { currentAgentDir, resolvePiCliPath } from "./paths.js";
import { PiPipeError } from "./pipe-error.js";
import { WaiterTable } from "./waiter-table.js";
import { currentInPiGate } from "./in-pi-gate.js";

/**
 * 从用户额外参数里抽出扩展声明（-e / --extension），并兼容：
 *   · ["-e", "/path"] / ["--extension", "/path"]
 *   · ["--extension=/path"] / ["-e=/path"]
 *   · ["-e /path"]（设置面板列表里把整段写成一个字符串的情况）
 * `--` 之后的参数是位置参数，原样保留、不解析。
 */
function extractExtensionArgs(extraArgs: readonly string[]): {
    paths: string[];
    rest: string[];
} {
    const paths: string[] = [];
    const rest: string[] = [];
    let afterDoubleDash = false;
    const addPath = (p: string): void => {
        const v = p.trim();
        if (v && !paths.includes(v)) paths.push(v);
    };
    for (let i = 0; i < extraArgs.length; i++) {
        const raw = extraArgs[i];
        if (afterDoubleDash) {
            rest.push(raw);
            continue;
        }
        if (raw === "--") {
            afterDoubleDash = true;
            rest.push(raw);
            continue;
        }
        if (raw === "-e" || raw === "--extension") {
            const next = extraArgs[i + 1];
            if (next !== undefined) {
                addPath(next);
                i++;
            } else {
                rest.push(raw); // 缺值保留给 pi 报错，不静默吞
            }
            continue;
        }
        if (raw.startsWith("--extension=")) {
            addPath(raw.slice("--extension=".length));
            continue;
        }
        if (raw.startsWith("-e=")) {
            addPath(raw.slice("-e=".length));
            continue;
        }
        if (raw.startsWith("--extension ") || raw.startsWith("-e ")) {
            const space = raw.indexOf(" ");
            addPath(raw.slice(space + 1));
            continue;
        }
        rest.push(raw);
    }
    return { paths, rest };
}

/**
 * 构建 pi 启动参数(pure, 可单测):
 *   --mode rpc + 可选 --session + 合并后的扩展参数 + 用户其余额外参数
 *
 * [为什么统一抽扩展参数]
 *   内部 in-pi 注入会带一个 -e；用户可能又在 launchArgs 里用 -e/--extension 加本地扩展。
 *   pi 的 --extension 本身是「可重复」的，单个 -e 只能接一个路径；
 *   这里把所有扩展声明汇总去重后按固定形态输出 `-e <path>` 序列（内部扩展在前），
 *   同时兼容用户在设置列表里把 "-e /path" 写成单个字符串、或用 --extension= 形式。
 */
export function buildPiBootArgs(
    extraArgs: readonly string[],
    bootSession: string | null,
    extensionPath: string | null = null,
): string[] {
    const args = ["--mode", "rpc"];
    if (bootSession) args.push("--session", bootSession);
    const { paths, rest } = extractExtensionArgs(extraArgs);
    const extensions: string[] = [];
    if (extensionPath) extensions.push(extensionPath);
    for (const p of paths) {
        if (!extensions.includes(p)) extensions.push(p);
    }
    for (const p of extensions) args.push("-e", p);
    args.push(...rest);
    return args;
}

/** 普通命令等回执的超时(与官方一致: 30s) */
const REQUEST_TIMEOUT_MS = 30_000;
/** 启动握手超时:给 node 冷启动 + 扩展加载留足时间 */
const START_TIMEOUT_MS = 15_000;
/** 停止宽限: 先 SIGTERM, 这么久还没退再 SIGKILL */
const KILL_GRACE_MS = 1_000;

/** get_state 回执里的会话状态(从官方 RPC 契约派生, 不手写副本) */
type GetStateData = Extract<RpcResponse, { command: "get_state"; success: true }>["data"];

// ═══════════════════════════════════════════════════════════
//  PiClient
// ═══════════════════════════════════════════════════════════

export class PiClient {
    /** 事件订阅者(每个 handler 只收一个参数: PiAllEvent) */
    private readonly handlers = new Set<PiAllEventHandler>();
    /** 等待回执的请求表 */
    private readonly waiter = new WaiterTable();
    private readonly log: Logger;

    // ── 状态(全部是"事实") ──
    /** 活着的进程; null = 未运行 */
    private proc: ChildProcess | null = null;
    /** 启动的单飞句柄; null = 未启动/已退出; 有值 = 启动中或已就绪 */
    private ready: Promise<void> | null = null;
    /** 最近一次失败的原因(给 UI 查) */
    private lastErr: PiStartErr | null = null;
    /**
     * 最近一次 get_state 的回执数据
     *   [为什么不另发探测] 启动握手本身就是 get_state, 它的回执就是完整会话状态;
     *   想显示模型/思考等级直接读它 → 零额外请求
     */
    private state: GetStateData | null = null;

    /** pi 的工作目录(启动参数之一 → 改了要 reload 才生效) */
    private cwd: string;
    /**
     * 冷启动时要直接进入的会话文件(--session)
     *   有 pending 会话时由 SessionController.applyPendingSession 设置
     *   → 避免先用默认空会话启动(空会话的 session_start 注入会污染界面)
     *   启动握手成功即清空(之后进程再崩重启就是普通新会话)
     */
    private bootSession: string | null = null;

    /** 内置 in-pi 扩展路径（dist/in-pi/index.mjs；是否注入由 in-pi-gate 决定） */
    private extensionPath: string | null;

    constructor(cwd: string, opts?: { logger?: Logger; extensionPath?: string }) {
        this.cwd = cwd;
        this.log = opts?.logger ?? createVSLogger("pi-client");
        this.extensionPath = opts?.extensionPath ?? null;
    }

    // ── 只读查询 ──
    getCwd(): string { return this.cwd; }
    isStarted(): boolean { return this.proc !== null; }
    get lastStartError(): PiStartErr | null { return this.lastErr; }

    /** 最近一次 get_state 的回执数据(只读, 不发请求); 没握手/已退出 → null */
    getStateSnapshot(): GetStateData | null { return this.state; }

    /** 设置/清除冷启动会话(--session; 仅在下次启动时生效) */
    setBootSession(path: string | null): void {
        this.bootSession = path;
    }

    /** 最近一次启动后实际带上的 --session(诊断/测试用) */
    getBootSession(): string | null {
        return this.bootSession;
    }

    /** 改工作目录(不改当前进程;调用方需要跟着 reload) */
    setCwd(next: string): boolean {
        const t = (next ?? "").trim();
        if (!t || t === this.cwd) return false;
        this.log.info(`改工作目录: ${this.cwd} → ${t}(需重启生效)`);
        this.cwd = t;
        return true;
    }

    // ═══════════════════════════════════════════════════════
    //  事件订阅(唯一出口)
    // ═══════════════════════════════════════════════════════

    /** 订阅 pi 的全部事件(协议事件 + 本地事件),返回取消订阅 */
    onEvent(handler: PiAllEventHandler): () => void {
        this.handlers.add(handler);
        return () => { this.handlers.delete(handler); };
    }

    private emit(event: PiAllEvent): void {
        for (const h of this.handlers) {
            try {
                h(event);
            } catch (err) {
                // 单个订阅者出错不能影响其它订阅者(也不能弄死 stdout 解析)
                this.log.error(`事件处理器抛出异常: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
    }

    // ═══════════════════════════════════════════════════════
    //  生命周期: start → boot
    // ═══════════════════════════════════════════════════════

    /**
     * 幂等启动
     *   已就绪 / 启动中 → 返回同一个 promise(并发调用不会重复 spawn)
     *   失败过 / 进程退出过 → ready 已被清空, 这里会重新启动
     *   失败时所有等待者都会拿到同一个 rejection
     */
    start(): Promise<void> {
        if (this.ready) return this.ready;

        const p = this.boot();
        this.ready = p; // 同步赋值 → 天然单飞

        // 失败 → 释放 memo, 下一次 send 可以重试; 原 p 仍会向等待者 reject
        p.catch(() => { if (this.ready === p) this.ready = null; });

        return p;
    }

    /** 真正的启动流程: 现读设置 → spawn → 握手 */
    private async boot(): Promise<void> {
        // 启动参数每次现读(改完设置 reload 就生效)
        const cliPath = resolvePiCliPath();
        if (!cliPath || !existsSync(cliPath)) {
            this.lastErr = { type: "not_found", cliPath };
            this.emit({
                type: "pi_start_failed",
                error: `找不到 pi CLI：${cliPath || "(路径为空)"}`,
            });
            throw new PiPipeError(this.lastErr);
        }
        const extraArgs = vsSettings.get("pi-bridge.launchArgs");
        // 原子边界：所有 in-pi 功能统一由 in-pi-gate 决定是否注入
        const gate = currentInPiGate(this.extensionPath);
        if (gate.reason === "missing-file") {
            this.log.warn(`in-pi 扩展文件不存在（跳过挂载）: ${this.extensionPath ?? "(未配置)"}`);
        }
        const args = buildPiBootArgs(extraArgs, this.bootSession, gate.path);
        this.log.info(`启动 pi: node ${cliPath} ${args.join(" ")}`);

        const proc = spawn("node", [cliPath, ...args], {
            cwd: this.cwd,
            stdio: ["pipe", "pipe", "pipe"],
            // pi 的数据目录(含用户设置 piAgentDir 的覆盖)显式传给子进程
            env: { ...process.env, PI_CODING_AGENT_DIR: currentAgentDir() },
        });
        this.proc = proc;
        this.listen(proc);
        this.emit({ type: "pi_starting" });

        try {
            // 握手 = 一次普通请求(走同一张等待表)
            const res = await this.request(proc, { type: "get_state" }, START_TIMEOUT_MS);
            if (!(res.type === "response" && res.success === true)) {
                throw new PiPipeError({ type: "getPack", response: res });
            }
            this.lastErr = null;
            this.bootSession = null; // 已带入当前进程; 以后重启不再复用
            this.log.info("pi 已就绪");
            this.emit({ type: "pi_ready" });
        } catch (err) {
            this.lastErr = err instanceof PiPipeError ? err.detail : null;
            this.emit({
                type: "pi_start_failed",
                error: err instanceof Error ? err.message : String(err),
            });
            this.stopProc(proc, "pi 启动失败");
            throw err;
        }
    }

    // ═══════════════════════════════════════════════════════
    //  通道: send / reply
    // ═══════════════════════════════════════════════════════

    /** 发一条命令并等回执(内部自动等启动就绪) */
    async send(command: RpcCommand): Promise<RpcResponse> {
        await this.start();
        const proc = this.proc;
        if (!proc) throw new Error("pi 未在运行(可能刚刚退出)");
        return this.request(proc, command, REQUEST_TIMEOUT_MS);
    }

    /**
     * 回复扩展的 UI 请求(select / confirm / input / editor 的结果)
     * pi 对 extension_ui_response 不发回执 → 直接写 stdin,不走 send
     */
    reply(response: RpcExtensionUIResponse): void {
        const stdin = this.proc?.stdin;
        if (!stdin || stdin.destroyed || !stdin.writable) {
            this.log.error("无法回复扩展请求: stdin 不可写");
            return;
        }
        stdin.write(JSON.stringify(response) + "\n");
    }

    /** 往 stdin 写一行并在等待表里开一条等待 */
    private request(
        proc: ChildProcess,
        command: RpcCommand,
        timeoutMs: number,
    ): Promise<RpcResponse> {
        const stdin = proc.stdin;
        if (!stdin || stdin.destroyed || !stdin.writable) {
            return Promise.reject(new PiPipeError({ type: "stdin_writable" }));
        }

        const { id, promise } = this.waiter.open(command.type, timeoutMs);
        try {
            stdin.write(JSON.stringify({ ...command, id }) + "\n");
        } catch (err) {
            this.waiter.cancel(id, new PiPipeError({
                type: "stdin_write",
                error: err instanceof Error ? err.message : String(err),
            }));
        }
        return promise;
    }

    // ═══════════════════════════════════════════════════════
    //  监听与收尾: listen → onLine → onDead / stopProc
    // ═══════════════════════════════════════════════════════

    /** 挂三类监听. 启动期和运行期行为完全一样 */
    private listen(proc: ChildProcess): void {
        // ── stdout: 行缓冲 + 分发(行缓冲是闭包局部变量,随进程生灭) ──
        let buf = "";
        proc.stdout?.on("data", (chunk: Buffer) => {
            buf += chunk.toString();
            let idx: number;
            while ((idx = buf.indexOf("\n")) >= 0) {
                const line = buf.slice(0, idx);
                buf = buf.slice(idx + 1);
                if (line.trim()) this.onLine(line);
            }
        });

        // ── stderr: 统一成一个本地事件 ──
        proc.stderr?.on("data", (chunk: Buffer) => {
            this.emit({ type: "stderr", text: chunk.toString() });
        });

        // ── 退出 / spawn 失败 ──
        proc.once("exit", (code, signal) => {
            const detail: PiQuit = { type: "pi_quit", code, signal };
            const local: PiLocalEvent = { type: "pi_exit", code, signal };
            this.onDead(proc, detail, local);
        });
        proc.once("error", (err) => {
            const detail: PiProc = { type: "pi_proc", error: err.message };
            const local: PiLocalEvent = { type: "pi_spawn_error", text: err.message };
            this.onDead(proc, detail, local);
        });
    }

    /** 一行 stdout: 回执 → 对号入座; 全部广播(回执也广播, 调试板要看) */
    private onLine(line: string): void {
        let data: stdOutEvent;
        try {
            data = JSON.parse(line) as stdOutEvent;
        } catch {
            this.log.error(`pi 输出非 JSON 行: ${line.slice(0, 120)}`);
            this.emit({ type: "pi_stdout_raw", text: line });
            return;
        }
        if (data.type === "response") {
            if (typeof data.id === "string") this.waiter.settle(data.id, data);
            // 先更新缓存再广播 → 订阅者收到事件时 getStateSnapshot() 已是新值
            if (data.success && data.command === "get_state") this.state = data.data;
        }
        this.emit(data);
    }

    /** 进程死了(自然退出 / spawn 失败): 不负责 kill */
    private onDead(proc: ChildProcess, detail: PiQuit | PiProc, local: PiLocalEvent): void {
        if (this.proc !== proc) return; // 已被 stopProc 清理过 → 不重复处理

        this.proc = null;
        this.ready = null; // 下次 send 会自动重新启动
        this.state = null; // 进程没了 → 缓存状态也失效
        this.lastErr = detail;
        this.waiter.failAll(new PiPipeError(detail));
        this.emit(local);
    }

    /** 主动停掉一个进程: 摘引用 → 所有等待失败 → SIGTERM(宽限后 SIGKILL) */
    private stopProc(proc: ChildProcess, reason: string): void {
        if (this.proc === proc) {
            this.proc = null;
            this.ready = null;
            this.state = null;
        }
        this.waiter.failAll(new Error(reason));

        if (proc.exitCode !== null || proc.signalCode !== null) return;
        proc.kill("SIGTERM");
        const timer = setTimeout(() => {
            if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
        }, KILL_GRACE_MS);
        proc.once("exit", () => clearTimeout(timer));
    }

    /** 主动停止(等进程真的退出) */
    async stop(): Promise<void> {
        const proc = this.proc;
        if (!proc) return;

        const gone = new Promise<void>((resolve) => {
            if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
            proc.once("exit", () => resolve());
            setTimeout(resolve, KILL_GRACE_MS + 200); // 兜底:不多等
        });
        this.stopProc(proc, "pi 已被主动停止");
        await gone;
    }

    /** 重启 pi(应用最新启动参数 / 最新 cwd) */
    async reload(): Promise<void> {
        const wasRunning = this.isStarted();
        this.log.info("reload: 重启 pi 进程(读取最新启动参数)");
        await this.stop();
        if (wasRunning) await this.start();
    }
}
