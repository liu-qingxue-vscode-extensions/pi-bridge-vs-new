/** 表单状态(唯一数据源 控件只是它的投影 )*/
export interface Draft {
    id?: string;
    label: string;
    hint: string;
    icon: string;
    type: "button" | "group";
    command: string;
    lockCommand: boolean;
    /** 参数列表(B32 ③ 按钮才有 )*/
    fields: CmdField[];
    /** 有参数时的收集方式 */
    inputMode: "serial" | "panel";
    /**
     * B33:父亲是谁(只有“在收纳器里新建”才有 )
     *
     * [它带来两条硬约束]
     *   ① type 锁死 button(不能再套收纳 )
     *   ② 父亲 lockCommand=true 时 command 锁死成父亲的
     * 这两条[保存时宿主还会再校验一遍]
     *   (FACTS #5:UI 的禁用永远不可信 )
     */
    parent?: {
        id: string;
        label: string;
        command?: string;
        lockCommand: boolean
    };
    /**
     * B33:已经是它的子按钮(编辑收纳器时读进来 )
     *   模板生成的结果就直接写在这里 保存时一起交给宿主
     */
    children?: CmdItem[];
}
/** 一个参数位(跟宿主端 command-store.ts 的 CmdField 一致 )*/
export interface CmdField {
    id: string;
    label: string;
    kind: "fixed" | "select" | "any";
    value?: string;
    options?: string[];
    subType?: "text" | "number";
}

/**
 * 一个按钮 / 收纳器(B33 只保留生成时会用到的字段 )
 * 容器里的一个条目(按钮 或 收纳器 ) 
 *
 * 完整版在宿主端 command-store.ts 这里只是为了让 children
 *   能读进来 / 写出去(保存时宿主会自己 normalize 一遍 )
 */
export interface CmdItem {
    /** 稳定标识(删除 / 更新时用它定位 )*/
    id: string;
    /** 按钮上显示的名字(也是首字图标的来源 )*/
    label: string;
    /**
     * 类型:button = 按钮 group = 收纳器
     *   收纳器点开会在气泡区上方弹出一横排按钮
     */
    type: "button" | "group";

    /** 悬停提示(说明这个按钮干什么 )*/
    hint?: string;
    /** 图标:emoji 或 codicon 名 留空则用 label 首字 */
    icon?: string;

    /** 要注入的斜杠命令(不带 / ) */
    command?: string;
    /**
     * 只有收纳器才有:预设命令 + 是否强制
     *   true  = 强制 里面加进来的按钮命令被锁死必须是它
     *   false = 软 只是预填 可以改
     */
    lockCommand?: boolean;

    /** 只有按钮才有:参数列表(0..N 见设计文档 )*/
    fields?: CmdField[];

    /**
     * 有参数时的收集方式
     *   serial = 串行弹窗(VS Code 原生 QuickPick / InputBox )
     *   panel  = 独立窗口一次填完
     */
    inputMode?: "serial" | "panel";

    /** 只有收纳器才有:子项 */
    children?: CmdItem[];
}