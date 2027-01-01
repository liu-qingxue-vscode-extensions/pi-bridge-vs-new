/**
 * in-pi 工具元数据（唯一真相，锁弹窗与工具注册共用）
 *
 * 工具注册时直接展开这里的 name/label/description；锁弹窗也从这里实时取，
 * 新增/修改工具只改这一处，不会出现另一份写死的文案。
 */
import { PROPOSE_TOOL_NAME } from "../bridge/proposal.js";
import {
    PROPOSAL_END_TOOL_NAME,
    PROPOSAL_START_TOOL_NAME,
    PROPOSAL_WRAP_TOOL_NAME,
} from "../bridge/proposal-take.js";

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
    label: "Single proposal (one edit)",
    description:
        "单提案：向 VS Code 提交一个原子代码修改提案（一个文件里的一段替换，或新建一个文件），" +
        "由用户在 VS Code 中审核，接受后才会应用修改。" +
        "【什么时候用】仅在用户明确要求把修改做成提案/先审核、希望慢而精地协作审阅、或把学习作为核心目的之一时使用；" +
        "它不是默认修改方式，日常修改直接用原生 edit/write，不要主动把所有修改都做成提案。" +
        "如果用户要的是“开始监控/录制一段连续操作/把多步修改合成一个提案”，请用提案监控工具 vs_proposal_start / vs_proposal_wrap / vs_proposal_end，不要连续调用本工具。" +
        "【参数】file 是相对工作区根目录的文件路径。" +
        "文件已存在：二选一提供 oldText（要替换的原文片段，必须与文件内容完全一致且全文件唯一）或 startLine/endLine（1-based 行号范围，含端点；endLine 省略=只改 startLine 这一行），不能同时给；" +
        "newText 是替换后的文本（空串表示删除选中的行）。" +
        "文件不存在：自动按新建文件提案处理，newText 是完整文件内容，省略 oldText/startLine/endLine；不要用 write 直接创建。" +
        "explanation 写给用户看为什么这样改，会显示在审核卡片里。" +
        "【结果】成功后像普通工具一样返回，本轮继续执行，不会暂停；只有需要立刻停下来等待用户审核时，才用 vs_pause 包装本工具。" +
        "同一时间只保留一个待审单提案，新单提案会替换旧的未处理单提案；用户在评论里讨论时正常回答即可。",
};

export const IN_PI_PAUSE_META: InPiToolMeta = {
    name: PAUSE_TOOL_NAME,
    label: "VS Pause (run tool, then pause)",
    description:
        "包装执行另一个工具，并在它成功后暂停本轮：工具结果写入后不再请求下一轮模型，等待用户处理。" +
        "用法：tool 填目标工具名，args 填目标工具的参数对象；" +
        "例如 { tool: \"vs_propose_single\", args: { file, oldText, newText, explanation } }（也可用 startLine/endLine 代替 oldText）。" +
        "直接调用目标工具不会暂停；只有通过 vs_pause 包装才会暂停；目标工具失败时不暂停（返回错误，便于继续修正）。" +
        "不能包装 vs_pause 自身；不要拿它包装普通只读工具；提案监控期间不能直接调用 vs_pause，也不能用 vs_proposal_wrap 包装 vs_pause。" +
        "注意：pi 的原生早停要求同一批所有工具结果都带 terminate，因此需要暂停时本轮尽量只调用 vs_pause 这一个工具。",
};

export const IN_PI_PROPOSAL_START_META: InPiToolMeta = {
    name: PROPOSAL_START_TOOL_NAME,
    label: "Start proposal monitor",
    description:
        "开始提案监控：把从开始到结束之间的一系列工具操作录制成一段连续提案记录，供后续整体回看/审核。" +
        "【认知框架】提案有两种形态：单提案（vs_propose_single）针对一次原子修改；提案监控（本组工具）针对一段连续操作（多步修改、多个文件、先后依赖），像录屏一样记录过程，并可在每一步写 proposalDescription 说明意图。" +
        "【什么时候用】仅在用户明确要求开始监控/开始录制提案/把这段连续修改做成一个提案/多步提案时使用；不要在普通修改或单提案场景主动开启。" +
        "【前提】当前工作区必须是 Git 仓库；会使用/初始化录制记录，无需额外操作。" +
        "【怎么用】单独调用本工具开始监控（不要和普通工具放在同一批）。成功后进入监控模式：监控模式下可直接使用的工具只有 vs_proposal_wrap 和 vs_proposal_end；每一步普通工具都必须用 vs_proposal_wrap 包装调用；结束时直接调用 vs_proposal_end（不要用包装器包装结束工具）。" +
        "【流程】结束监控时会把工作区回退到开始状态，并把这段操作拆成逐帧提案交给用户审核；一次工具调用即使修改多个文件也只算同一帧（整帧一起通过/拒绝，帧内可切换文件查看）；新建文件审核时先显示为空占位，通过后写入内容、拒绝则删除；全部帧审核结束后才会把审核结论返回给你。不能重复开始。",
};

export const IN_PI_PROPOSAL_WRAP_META: InPiToolMeta = {
    name: PROPOSAL_WRAP_TOOL_NAME,
    label: "Proposal monitoring wrapper",
    description:
        "提案监控包装工具：在监控模式下执行一个普通工具，并可为这一步附加 proposalDescription（提案描述：这一步要做什么/为什么，给用户后续审核看）。" +
        "【什么时候用】在 vs_proposal_start 开始监控之后，凡是调用普通工具（例如 edit、write、read、bash、grep、find、ls、vs_propose_single）都必须通过本工具调用；不要直接调用普通工具，否则会被拦截。非监控模式通常直接调用普通工具即可，不需要包装。" +
        "【参数】tool：要调用的目标工具名；args：传给目标工具的参数对象（省略等于 {}；必须是结构化对象，不能是字符串编码的 JSON；结构必须与目标工具原生 schema 一致，例如包装 edit 时用 path + edits 数组，每项 oldText/newText）；proposalDescription：可选字符串，写这一步修改的意图（修改类步骤建议写清；没有就省略，记录为 null）。" +
        "【不能包装】不能包装 vs_proposal_start（模式开启）、vs_proposal_end（模式结束）、vs_pause（停止工具），也不能包装 vs_proposal_wrap 自身，避免嵌套。" +
        "【返回】把目标工具的结果原样作为本工具的返回。",
};

export const IN_PI_PROPOSAL_END_META: InPiToolMeta = {
    name: PROPOSAL_END_TOOL_NAME,
    label: "End proposal monitor",
    description:
        "结束提案监控：结束瞬间把工作区回退到开始状态，并把这一段操作逐帧交给用户审核。" +
        "审核规则：用户逐帧审核，通过一帧会立即应用到工作区并自动进入下一帧；用户拒绝则当前帧及后续全部未通过；工作区冲突或审核期间 AI 修改工作区也会让未决策帧全部未通过。" +
        "【什么时候用】当前监控段完成时直接调用本工具，不要用 vs_proposal_wrap 包装它。" +
        "【pause 参数】可选布尔值 pause（默认 false）：true 表示结束工具结果写入后直接停下来，不再请求下一轮模型（等同 vs_pause 的停顿效果）；false/省略则结束后继续返回模型。" +
        "【结果】审核整个结束后才会收到审核结果消息；不要在结束前向用户声称已通过或已回退。不在监控模式时调用会报错。",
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
    IN_PI_PROPOSAL_START_META,
    IN_PI_PROPOSAL_WRAP_META,
    IN_PI_PROPOSAL_END_META,
    IN_PI_TOUR_LIST_META,
    IN_PI_TOUR_CREATE_META,
    IN_PI_TOUR_EDIT_META,
    IN_PI_TOUR_DELETE_META,
];

/** 宿主推给锁弹窗的实时工具目录 */
export function inPiToolInfos(): InPiToolInfo[] {
    return IN_PI_TOOL_METAS.map((t) => ({ name: t.name, label: t.label, description: t.description }));
}
