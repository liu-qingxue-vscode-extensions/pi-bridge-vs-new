
import { RpcResponse } from "@earendil-works/pi-coding-agent"

export type PiStartErr = Timeout | StdinWritable | StdinWrite
    | GetPack | BadStdout | PiQuit | PiProc | Notfound

export interface Timeout {
    type: "timeout"
    t: number
}
export interface StdinWritable {
    type: "stdin_writable"
}
/** 找不到 pi:cliPath 为空(自动探测失败)或文件不存在 */
export interface Notfound {
    type: "not_found"
    cliPath: string
}
export interface StdinWrite {
    type: "stdin_write"
    error: string
}
export interface GetPack {
    type: "getPack"
    response: RpcResponse
}
export interface BadStdout {
    type: "bad_stdout"
    badData: string
}
export interface PiQuit {
    type: "pi_quit"
    code: number | null
    signal: NodeJS.Signals | null
}
export interface PiProc {
    type: "pi_proc"
    error: string
}
