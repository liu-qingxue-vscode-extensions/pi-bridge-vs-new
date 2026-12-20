/**
 * waiter-table - 等待回执的请求表
 *
 * 只做三件事: 开单 / 销单 / 全部失败。不碰进程,不碰协议解析。
 * 所有权柄(timer / resolve / reject)都活在这张表里,不散到外面。
 */
import type { RpcResponse } from "../types/pi-type.js";
import { PiPipeError } from "./pipe-error.js";

interface PendingRequest {
    resolve: (response: RpcResponse) => void;
    reject: (error: Error) => void;
}

export class WaiterTable {
    private seq = 0;
    private readonly map = new Map<string, PendingRequest>();

    /** 开一条等待, 返回它的 id(要写进请求)与 promise */
    open(cmdType: string, timeoutMs: number): { id: string; promise: Promise<RpcResponse> } {
        const id = `req_${++this.seq}`;

        const promise = new Promise<RpcResponse>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.map.delete(id);
                reject(new PiPipeError(
                    { type: "timeout", t: timeoutMs },
                    `等待 ${cmdType} 回执超时(${timeoutMs}ms)`,
                ));
            }, timeoutMs);

            this.map.set(id, {
                resolve: (response) => { clearTimeout(timer); resolve(response); },
                reject: (error) => { clearTimeout(timer); reject(error); },
            });
        });

        return { id, promise };
    }

    /** 收到回执: 有这一单就兑现 */
    settle(id: string, response: RpcResponse): void {
        const pending = this.map.get(id);
        if (!pending) return;
        this.map.delete(id);
        pending.resolve(response);
    }

    /** 单条失败(如写入 stdin 抛错) */
    cancel(id: string, error: Error): void {
        const pending = this.map.get(id);
        if (!pending) return;
        this.map.delete(id);
        pending.reject(error);
    }

    /** 全部失败(进程退出 / 启动失败) */
    failAll(error: Error): void {
        for (const pending of this.map.values()) pending.reject(error);
        this.map.clear();
    }
}
