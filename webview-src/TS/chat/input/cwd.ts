/**
 * input/cwd.ts - 输入区下方工作目录显示（完整路径放 title）
 */
import { footCwd } from "../dom.js";
import { ui } from "../state.js";
import { shortenPath } from "../format.js";
import type { BackMsg } from "../../back-type.js";

type CwdData = BackMsg<"cwd">["payload"];

export function showCwd(p: CwdData): void {
    const path = (p.path ?? "");
    const short = (p.short ?? path);
    // 显示用 short(~ 前缀压缩), 过长时中间省略保留首尾
    footCwd.textContent = shortenPath(short, 40);
    footCwd.title = path;
    // B38:存一份给 bash 终端提示符用
    ui.cwd = path;
    ui.cwdShort = short;
}
