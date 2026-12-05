/** 宿主推来的会话元数据(与 src/pi/session-store.ts 的 SessionInfo 同构 ) */
export interface SessionInfo {
    path: string;
    id: string;
    cwd: string;
    cwdKey: string;
    createdAt: number;
    /** 会话名(~69% 有 没有则退回显示短 id )*/
    name?: string;
    /** 异常原因(有值 = 文件坏了 → 标红且禁止切换 )*/
    broken?: string;
    /** 轮次(用户消息数 - 只有刷新过才有 否则显示 "?")*/
    turns?: number;
    /**
     * 父会话路径(B24 fork 树用 )
     *
     *  来自会话文件首行的 parentSession (clone / fork 会写 )
     *  → 渲染时把子会话[缩进]到父下面
     */
    parent?: string;
}