/**
 * in-pi 工具元数据（唯一真相，锁弹窗与工具注册共用）
 *
 * 工具注册时直接展开这里的 name/label/description；锁弹窗也从这里实时取，
 * 新增/修改工具只改这一处，不会出现另一份写死的文案。
 */
import { PROPOSE_TOOL_NAME } from "../bridge/proposal.js";

export interface InPiToolMeta {
    name: string;
    label: string;
    description: string;
}

export interface InPiToolInfo {
    name: string;
    label: string;
    description: string;
}

export const PAUSE_TOOL_NAME = "vs_pause";

export const IN_PI_PROPOSE_META: InPiToolMeta = {
    name: PROPOSE_TOOL_NAME,
    label: "VS Propose (needs review)",
    description:
        "向 VS Code 提交一份代码提案，由用户审核后再写入文件。" +
        "【何时使用】仅在以下情况主动使用：① 用户明确要求把修改作为提案先审核；" +
        "② 用户希望与 AI 协作，以慢而精的方式逐步审阅、打磨修改；" +
        "③ 以用户学习为核心目的之一（用户希望看到 diff 和解释后再决定是否接受）。" +
        "其他日常修改请直接使用原生 edit/write；提案不是默认修改方式，用户没有表达上述意图时不要主动把所有修改都做成提案。" +
        "【怎么提交】自动支持修改现有文件和创建新文件：" +
        "file 为相对工作区根目录的路径。" +
        "① 文件已存在 → 修改现有文件，二选一定位方式（不要同时提供）：" +
        "A) oldText：要替换的原文片段，必须与文件内容（含缩进/空行）完全一致，且在整个文件里唯一；" +
        "找不到或匹配到多处会直接报错，newText 是替换这段原文的文本；" +
        "B) startLine/endLine：1-based 行号范围（含端点，endLine 省略=只改 startLine 这一行），" +
        "newText 是替换后的整段文本（空串表示删除这些行）。" +
        "② 文件不存在 → 自动视为新建文件：不需要提供 startLine/endLine/oldText，" +
        "newText 必须是新文件的完整内容；宿主会先把文件创建出来供用户审核，" +
        "用户接受则保留文件，拒绝则删除这个新建文件（仅在上述适用场景下使用）。" +
        "explanation 写给用户看为什么这么改。" +
        "提交成功后会像普通工具一样返回，本轮继续执行、不会暂停；" +
        "只有需要停下来等待用户审核时，才用 vs_pause 包装调用本工具。" +
        "一次只提交一个提案（新提案会替换旧的未处理提案）。" +
        "用户之后在评论里讨论时，正常回答即可，不需要再调用本工具。" +
        "等待用户对提案做出反应，无论是接受还是拒绝，你都会收到明确反馈,没收到=还没处理",
};

export const IN_PI_PAUSE_META: InPiToolMeta = {
    name: PAUSE_TOOL_NAME,
    label: "VS Pause (run tool, then pause)",
    description:
        "包装执行另一个工具，并在它成功后暂停本轮：工具结果写入后不再请求下一轮模型，等待用户处理。" +
        "用法：tool 填写目标工具名，args 填写目标工具的参数对象；" +
        "例如 { tool: \"vs_propose\", args: { file, oldText, newText, explanation } }（也可用 startLine/endLine 代替 oldText）。" +
        "直接调用目标工具不会暂停；只有通过 vs_pause 包装才会暂停。" +
        "目标工具失败时不暂停（返回错误，便于你继续修正）。" +
        "不能包装 vs_pause 自身；也不要拿它包装普通只读/编辑工具。" +
        "注意：pi 的原生早停要求同一批所有工具结果都带 terminate，因此需要暂停时本轮尽量只调用 vs_pause 这一个工具。",
};

export const IN_PI_TOUR_LIST_META: InPiToolMeta = {
    name: "vs_tour_list",
    label: "List tours (outline)",
    description:
        "查看讲解剧本。不传 tour 时列出所有剧本摘要；传 tour（id 或标题）返回 outline（每帧文件/行号/讲解预览）；" +
        "再传 step（1-based）才返回该帧完整讲解文字。默认不返回全文以节省上下文。",
};

export const IN_PI_TOUR_CREATE_META: InPiToolMeta = {
    name: "vs_tour_create",
    label: "Create tour (snapshot)",
    description:
        "创建一份讲解剧本。步骤参数 steps 是帧数组：每帧只需 {file,line,endLine?,note}（行号 1-based），" +
        "不需要提供代码内容——工具会从当前干净的工作区读取文件、校验行号，并给每帧绑定当前 Git commit。" +
        "要求工作区干净（请先提交/清理，工具不会自动 commit）；之后播放时用 Git 推导这些行在真实文件里的当前位置。" +
        "可选 play=true 时创建完成后立刻在 VS Code 中播放（默认 false）。" +
        "剧本用于讲解代码，不是修改代码的提案。",
};

export const IN_PI_TOUR_EDIT_META: InPiToolMeta = {
    name: "vs_tour_edit",
    label: "Edit tour (incremental)",
    description:
        "增量修改剧本，只传变更操作，不重写整份。edits 数组按顺序作用于当前帧数组（序号 1-based，随操作实时变化）。" +
        "支持：set_title / patch_step(改 note/file/line/endLine) / replace_step / insert(帧后插入，after=0 最前) / " +
        "append(追加帧) / delete / move(from,to)。只改 note/标题/顺序/删除不需要干净工作区；" +
        "改 file/line/endLine 或新增/替换帧时，要求工作区干净并把这些帧绑定到当前 Git HEAD。" +
        "失效帧修复：先提交当前代码，再用 patch_step 更新它的 file/line 即可重新激活。" +
        "可选 play=true 时修改完成后立刻在 VS Code 中播放（默认 false）。",
};

export const IN_PI_TOUR_DELETE_META: InPiToolMeta = {
    name: "vs_tour_delete",
    label: "Delete tour",
    description:
        "删除一份剧本文件及其固定快照的隐藏 ref（不影响代码，也不删除 Git 提交）。" +
        "tour 为 id 或标题；只在用户明确要求删除某份剧本时调用。",
};

export const IN_PI_TOOL_METAS: readonly InPiToolMeta[] = [
    IN_PI_PROPOSE_META,
    IN_PI_PAUSE_META,
    IN_PI_TOUR_LIST_META,
    IN_PI_TOUR_CREATE_META,
    IN_PI_TOUR_EDIT_META,
    IN_PI_TOUR_DELETE_META,
];

/** 宿主推给锁弹窗的实时工具目录 */
export function inPiToolInfos(): InPiToolInfo[] {
    return IN_PI_TOOL_METAS.map((t) => ({ name: t.name, label: t.label, description: t.description }));
}
