import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import type {
    RpcCommand,
    RpcResponse,
    RpcExtensionUIResponse,
    PiLocalEvent,
    stdOutEvent
} from "../types/pi-type.js";
import { createCLogger, Logger } from "../logger.js";

/** 等待回执的超时(与官方一致:30s ) */
const REQUEST_TIMEOUT_MS = 30_000;
/** 停止时的宽限:先 SIGTERM,这么久还没退再 SIGKILL */
const KILL_GRACE_MS = 1_000;
const START_TIMEOUT_MS = 1_000

interface PendingRequest {
    resolve: (response: RpcResponse) => void;
    reject: (error: Error) => void;
}

type PiProcStatus = { status: "dead", err: string | null }
    | { status: "starting" }
    | { status: "alive", proc: ChildProcess };

interface RunPiInfo {
    /** 工作目录 */
    cwd: string;
    /** pi 的 CLI 入口(dist/cli.js 的绝对路径) */
    cliPath: string;
    /** 额外参数(如 --no-session --no-extensions ...) */
    args: string[];
    /** 额外环境变量 */
    env: Record<string, string | undefined>;
}
export interface PiProcHandlers {
    stderr: (text: string) => void,
    stdout: (msg: stdOutEvent) => void,
    local: (msg: PiLocalEvent) => void,
}
export interface OwnRpcClientOptions extends RunPiInfo {
    /** 日志回调(不传则只输出 error 到 console ) */
    logger: Logger;
}
export class OwnRpcClient {
    // 启动准备
    private pi: PiProcStatus = { status: "dead", err: null };
    private runPiInfo: RunPiInfo;
    private log: Logger;
    // 处理活着时
    private stdoutBuffer: string = "";
    private stderrText: string = "";
    private handlers: PiProcHandlers;
    //pending
    private readonly pending = new Map<string, PendingRequest>();
    private pendingIdMax: number = 0
    constructor(
        option: OwnRpcClientOptions,
        handlers: PiProcHandlers
    ) {
        const { logger, ...runPiInfo } = option;
        this.log = logger;
        this.runPiInfo = runPiInfo;
        this.handlers = handlers
    }
    async start(): Promise<boolean> {
        if (this.pi.status === "alive") {
            this.log.debug("pi的启动幂等成功")
            return true
        };
        if (this.pi.status === "starting") {
            throw new Error("正在启动中，再次触发了启动行为");
        }
        if (this.pi.err) this.log.debug(`上次启动失败:${this.pi.err}`);
        this.pi = { status: "starting" };
        const { cwd, cliPath, args, env } = this.runPiInfo;
        const proc = spawn("node", [cliPath, ...args], {
            cwd: cwd,
            env: { ...process.env, ...env },
            stdio: ["pipe", "pipe", "pipe"],
        });
        if (!proc.stdin.writable) {
            this.pi = { status: "dead", err: "Pi启动失败!stdin不可写?" }
            return false
        }
        this.handlers.stdout = (msg: stdOutEvent) => {
            if (this.pi.status !== "starting") return
            if (msg.type !== "response") return;
            if (this.pending.size !== 1) throw new Error("代码错误!")
            const f = this.pending.values().next().value as PendingRequest;
            const startSuccese = msg.command === "get_state" && msg.success === true && msg.id === "req_1";
            if (startSuccese) {
                f.resolve(msg)
                this.pi = { status: "alive", proc: proc }
            } else {
                const errMsg = `启动Pi时的探测错误,Pi启动失败`
                // this.log.error(msg)
                f.reject(new Error(errMsg))
                this.pi = { status: "dead", err: errMsg }
            }
        }
        this.handlers.local = (msg: PiLocalEvent) => {
            this.pi = {
                status: "dead",
                err: `启动Pi时get_state收到了:${msg}`
            }
        }
        this.handlers.stderr = () => { }
        this.listen(proc);
        try {
            await this._send(proc.stdin.write, { type: "get_state" });
        } catch (err) {
            this.pi = { status: "dead", err: err instanceof Error ? err.message : String(err) };
            return false;
        }
        // _send resolve 说明收到了响应；此时 stdout handler 应已把状态改成 alive/dead
        if (this.pi.status === "dead") return false;
        if (this.pi.status === "alive") return true;
        return false;
    }
    private async _send(
        stdinW: (chunk: any, callback?: ((error: Error | null | undefined) => void) | undefined) => boolean,
        command: RpcCommand
    ): Promise<RpcResponse> {
        const id = `req_${++this.pendingIdMax}`;
        return new Promise<RpcResponse>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`等待 ${command.type} 回执超时(${REQUEST_TIMEOUT_MS}ms)`));
            }, REQUEST_TIMEOUT_MS);

            this.pending.set(id, {
                resolve: (response) => {
                    clearTimeout(timer);
                    resolve(response);
                },
                reject: (error) => {
                    clearTimeout(timer);
                    reject(error);
                },
            });

            try {
                stdinW(JSON.stringify({ ...command, id }) + "\n");
            } catch (err) {
                this.pending.delete(id);
                clearTimeout(timer);
                reject(err instanceof Error ? err : new Error(String(err)));
            }
        });
    }
    async send(command: RpcCommand): Promise<RpcResponse> {
        const s = this.pi.status
        if (s === "idle") {
            await this.start()
            return this.send(command)
        } else if (s === "starting") {
            return this.send(command)
        }
        const stdin = this.pi.proc.stdin;
        if (!stdin || stdin.destroyed || !stdin.writable) {
            throw new Error("pi 未启动或 stdin 不可写");
        }
    }
    async getState(): Promise<unknown> {
        return this.dataOf(await this.send({ type: "get_state" }));
    }
    private listen(proc: ChildProcessWithoutNullStreams) {
        // ── stdout:逐行解析 ──
        proc.stdout?.on("data", (chunk: Buffer) => {
            this.resolveStdout(chunk)
        })
        // ── stderr:累积 + 事件式分发(官方没有的能力)──
        proc.stderr?.on("data", (chunk: Buffer) => {
            const text = chunk.toString();
            this.stderrText += text;
            this.handlers.stderr(text);
        });

        // ── 退出:让所有挂起的请求立即失败(而不是干等到超时 )──
        proc.once("exit", (code, signal) => {
            let err: string | null = `pi 进程退出 (code=${code} signal=${signal})`;
            if (code === 0 && signal === null) err = null
            this.pi = {
                status: "dead",
                err: err
            }
            this.rejectAll(err || "Pi被用户退出了");
            this.handlers.local({ type: "pi_exit", code, signal });
        });
        proc.once("error", (err) => {
            this.pi = {
                status: "dead",
                err: (`启动 pi 的子进程层面: ${err.message}`)
            }
            this.rejectAll(err.message);
            this.handlers.local({ type: "pi_spawn_error", text: err.message });
        });
    }
    private resolveStdout(chunk: Buffer) {
        this.stdoutBuffer += chunk.toString();
        let idx: number;
        while ((idx = this.stdoutBuffer.indexOf("\n")) >= 0) {
            const line = this.stdoutBuffer.slice(0, idx);
            this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1);
            if (!line.trim()) return;
            let data: stdOutEvent;
            try {
                data = JSON.parse(line) as stdOutEvent;
                this.handlers.stdout(data)
            } catch {
                // 不是 JSON 的行(pi 偶尔会混入非协议输出)→ 不当错误
                this.log.error(` 非 JSON 行: ${line.slice(0, 120)}`);
                this.handlers.local({ type: "pi_stdout_raw", text: line });
                return;
            }
        }
    }
    /** 从回执里取 data;失败则抛错(与官方 getData 行为一致 ) */
    private dataOf(response: RpcResponse): unknown {
        if (response.success) return (response as { data?: unknown }).data;
        throw new Error((response as { error?: string }).error ?? "命令失败(无错误信息)");
    }
    /** 所有挂起请求立即失败 */
    private rejectAll(error: string): void {
        for (const pending of this.pending.values()) pending.reject(new Error(error));
        this.pending.clear();
    }
}