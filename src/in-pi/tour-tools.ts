/**
 * tour-tools - 剧本（代码讲解快照）的 AI 工具
 *
 * 5 个工具：list / create / edit / play / delete。
 * 数据层在 bridge/tour.ts；这里只做参数适配和返回给模型看的紧凑文本。
 */
import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
    TOUR_PLAY_ENTRY_CUSTOM_TYPE,
    createTour,
    deleteTour,
    editTour,
    findTour,
    listTours,
    tourOutline,
    tourSummary,
    type Tour,
} from "../bridge/tour/index.js";

const StepSchema = Type.Object({
    file: Type.String({ description: "工作区相对文件路径，如 src/auth/login.ts" }),
    line: Type.Number({ description: "起始行号（1-based）" }),
    endLine: Type.Optional(Type.Number({ description: "结束行号（1-based，可选）" })),
    note: Type.String({ description: "这一帧给用户看的讲解文字（Markdown）" }),
});

const EditsSchema = Type.Array(
    Type.Union([
        Type.Object({
            op: Type.Literal("set_title"),
            title: Type.String({ description: "新的剧本标题" }),
        }),
        Type.Object({
            op: Type.Literal("patch_step"),
            index: Type.Number({ description: "帧序号（1-based，当前数组）" }),
            note: Type.Optional(Type.String({ description: "只改这一帧的讲解" })),
            file: Type.Optional(Type.String({ description: "只改这一帧的文件" })),
            line: Type.Optional(Type.Number({ description: "只改这一帧的起始行" })),
            endLine: Type.Optional(Type.Union([Type.Number(), Type.Null()], { description: "结束行；null 表示清除" })),
        }),
        Type.Object({
            op: Type.Literal("replace_step"),
            index: Type.Number({ description: "帧序号（1-based）" }),
            step: StepSchema,
        }),
        Type.Object({
            op: Type.Literal("insert"),
            after: Type.Number({ description: "插在第几帧之后（0 = 最前）" }),
            step: StepSchema,
        }),
        Type.Object({
            op: Type.Literal("append"),
            steps: Type.Array(StepSchema, { description: "追加到末尾的帧列表" }),
        }),
        Type.Object({
            op: Type.Literal("delete"),
            index: Type.Number({ description: "要删除的帧序号（1-based）" }),
        }),
        Type.Object({
            op: Type.Literal("move"),
            from: Type.Number({ description: "原序号（1-based）" }),
            to: Type.Number({ description: "目标序号（1-based）" }),
        }),
    ]),
);

function toolError(err: unknown): {
    content: { type: "text"; text: string }[];
    details: Record<string, never>;
    isError: true;
} {
    const message = err instanceof Error ? err.message : String(err);
    return {
        content: [{ type: "text", text: `剧本操作失败: ${message}` }],
        details: {},
        isError: true,
    };
}

function tourLine(tour: Tour): string {
    const s = tourSummary(tour);
    const broken = s.brokenCount > 0 ? ` · 失效 ${s.brokenCount} 帧` : "";
    return `「${s.title}」 ${s.stepCount} 帧${broken} · id=${s.id} · 更新 ${s.updatedAt ?? s.createdAt}`;
}

function formatOutline(tour: Tour): string {
    const outline = tourOutline(tour);
    const lines = [
        `剧本「${outline.title}」 id=${outline.id} · ${outline.stepCount} 帧` +
            `${outline.brokenCount > 0 ? ` · 失效 ${outline.brokenCount} 帧` : ""}`,
        ...outline.steps.map(
            (s) =>
                `${s.index}. ${s.file}:${s.line}${s.endLine !== undefined ? `-${s.endLine}` : ""}` +
                `${s.broken ? ` [失效: ${s.brokenReason ?? "代码已变更"}]` : ""}` +
                ` — ${s.notePreview}`,
        ),
    ];
    return lines.join("\n");
}

function workspaceRoot(ctx: ExtensionToolContext | undefined): string {
    const cwd = ctx?.cwd;
    return typeof cwd === "string" && cwd.trim() ? cwd : process.cwd();
}

export function registerTourTools(pi: ExtensionAPI): void {
    pi.registerTool({
        name: "vs_tour_list",
        label: "List tours (outline)",
        description:
            "查看讲解剧本。不传 tour 时列出所有剧本摘要；传 tour（id 或标题）返回 outline（每帧文件/行号/讲解预览）；" +
            "再传 step（1-based）才返回该帧完整讲解文字。默认不返回全文以节省上下文。",
        promptSnippet: "vs_tour_list: list tours or get a tour outline/one full step",
        promptGuidelines: [
            "修改/播放/删除剧本前先用 vs_tour_list 查到准确的 id 或标题与帧序号；不要把整份剧本全文塞进上下文。",
        ],
        parameters: Type.Object({
            tour: Type.Optional(Type.String({ description: "剧本 id 或标题；省略则列出全部" })),
            step: Type.Optional(Type.Number({ description: "查看指定帧的完整讲解（1-based，需要同时传 tour）" })),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            try {
                const root = workspaceRoot(ctx);
                const key = typeof params.tour === "string" ? params.tour.trim() : "";
                if (!key) {
                    const tours = listTours(root);
                    if (tours.length === 0) {
                        return { content: [{ type: "text", text: "还没有任何剧本。" }], details: { tours: [] } };
                    }
                    const text = `共 ${tours.length} 个剧本:\n` + tours.map((t) => `- ${tourLine(t)}`).join("\n");
                    return { content: [{ type: "text", text }], details: { tours: tours.map(tourSummary) } };
                }
                const tour = findTour(root, key);
                if (!tour) {
                    return toolError(new Error(`找不到剧本「${key}」`));
                }
                let text = formatOutline(tour);
                let fullStep: { index: number; note: string } | undefined;
                if (params.step !== undefined) {
                    const index = params.step;
                    if (!Number.isInteger(index) || index < 1 || index > tour.steps.length) {
                        return toolError(new Error(`step 超出范围（1-${tour.steps.length}）: ${index}`));
                    }
                    const step = tour.steps[index - 1];
                    fullStep = { index, note: step.note };
                    text += `\n\n第 ${index} 帧完整讲解:\n${step.note}`;
                }
                return {
                    content: [{ type: "text", text }],
                    details: { outline: tourOutline(tour), ...(fullStep ? { step: fullStep } : {}) },
                };
            } catch (err) {
                return toolError(err);
            }
        },
    });

    pi.registerTool({
        name: "vs_tour_create",
        label: "Create tour (snapshot)",
        description:
            "创建一份讲解剧本。步骤参数 steps 是帧数组：每帧只需 {file,line,endLine?,note}（行号 1-based），" +
            "不需要提供代码内容——工具会从当前干净的工作区读取文件、校验行号，并给每帧绑定当前 Git commit。" +
            "要求工作区干净（请先提交/清理，工具不会自动 commit）；之后播放时用 Git 推导这些行在真实文件里的当前位置。" +
            "剧本用于讲解代码，不是修改代码的提案。",
        promptSnippet: "vs_tour_create: create a code walkthrough tour bound to current clean Git HEAD",
        promptGuidelines: [
            "创建前确认 git 工作区干净且目标代码已提交；若被脏工作区拒绝，提示用户先提交，不要自行 git commit。",
            "不需要提供代码内容，只要给真实行号；帧数多时可以先用少量帧创建，再通过 vs_tour_edit 的 append 分批补，失败时只重试失败批次。",
            "讲解文字是给用户看的 Markdown；不要调用 vs_tour_create 来修改代码。",
        ],
        parameters: Type.Object({
            title: Type.String({ description: "剧本标题（唯一；同名会被拒绝）" }),
            steps: Type.Array(StepSchema, { minItems: 1, description: "帧列表，每帧指向某文件某行并带讲解" }),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            try {
                const tour = createTour(workspaceRoot(ctx), { title: params.title, steps: params.steps });
                return {
                    content: [
                        {
                            type: "text",
                            text: `已创建剧本 ${tourLine(tour)}。\n需要给用户看时调用 vs_tour_play（tour="${tour.id}"）。`,
                        },
                    ],
                    details: { ...tourSummary(tour) },
                };
            } catch (err) {
                return toolError(err);
            }
        },
    });

    pi.registerTool({
        name: "vs_tour_edit",
        label: "Edit tour (incremental)",
        description:
            "增量修改剧本，只传变更操作，不重写整份。edits 数组按顺序作用于当前帧数组（序号 1-based，随操作实时变化）。" +
            "支持：set_title / patch_step(改 note/file/line/endLine) / replace_step / insert(帧后插入，after=0 最前) / " +
            "append(追加帧) / delete / move(from,to)。只改 note/标题/顺序/删除不需要干净工作区；" +
            "改 file/line/endLine 或新增/替换帧时，要求工作区干净并把这些帧绑定到当前 Git HEAD。" +
            "失效帧修复：先提交当前代码，再用 patch_step 更新它的 file/line 即可重新激活。",
        promptSnippet: "vs_tour_edit: patch a tour incrementally (notes/steps) without resending the whole script",
        promptGuidelines: [
            "修改已有剧本一律用 vs_tour_edit 增量操作，不要重新 vs_tour_create 整份；先 vs_tour_list 查序号。",
            "只改文字用 patch_step 的 note（不需要干净）；新增帧用 append/insert；修复失效帧先确保工作区干净再 patch_step 行号。",
        ],
        parameters: Type.Object({
            tour: Type.String({ description: "剧本 id 或标题" }),
            edits: EditsSchema,
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            try {
                const tour = editTour(workspaceRoot(ctx), {
                    tour: params.tour,
                    edits: params.edits,
                });
                return {
                    content: [{ type: "text", text: `已修改剧本 ${tourLine(tour)}。` }],
                    details: { ...tourSummary(tour) },
                };
            } catch (err) {
                return toolError(err);
            }
        },
    });

    pi.registerTool({
        name: "vs_tour_play",
        label: "Play tour in VS Code",
        description:
            "让 VS Code 播放指定剧本（在虚拟快照文件上打开对应帧、高亮行范围并显示讲解与翻页按钮）。" +
            "tour 为 id 或标题；可选 step（1-based）指定从哪一帧开始。",
        promptSnippet: "vs_tour_play: open a code walkthrough tour in VS Code",
        promptGuidelines: [
            "用户说“讲一下/播放讲解/带我看看这个剧本”时，创建或找到剧本后调用本工具开始播放。",
        ],
        parameters: Type.Object({
            tour: Type.String({ description: "剧本 id 或标题" }),
            step: Type.Optional(Type.Number({ description: "起始帧序号（1-based，可选）" })),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            try {
                const tour = findTour(workspaceRoot(ctx), params.tour.trim());
                if (!tour) return toolError(new Error(`找不到剧本「${params.tour}」`));
                let step: number | undefined;
                if (params.step !== undefined) {
                    if (!Number.isInteger(params.step) || params.step < 1 || params.step > tour.steps.length) {
                        return toolError(new Error(`step 超出范围（1-${tour.steps.length}）: ${params.step}`));
                    }
                    step = params.step;
                }
                pi.appendEntry(TOUR_PLAY_ENTRY_CUSTOM_TYPE, {
                    tourId: tour.id,
                    ...(step !== undefined ? { step } : {}),
                });
                return {
                    content: [
                        {
                            type: "text",
                            text: `已请求 VS Code 播放剧本「${tour.title}」${step ? `（从第 ${step} 帧开始）` : ""}。`,
                        },
                    ],
                    details: { ...tourSummary(tour), ...(step !== undefined ? { step } : {}) },
                };
            } catch (err) {
                return toolError(err);
            }
        },
    });

    pi.registerTool({
        name: "vs_tour_delete",
        label: "Delete tour",
        description:
            "删除一份剧本文件及其固定快照的隐藏 ref（不影响代码，也不删除 Git 提交）。" +
            "tour 为 id 或标题；只在用户明确要求删除某份剧本时调用。",
        promptSnippet: "vs_tour_delete: delete a walkthrough tour (only on explicit user request)",
        promptGuidelines: ["只有用户明确要求删除某份剧本时才调用；不确定标题时先 vs_tour_list 列出。"],
        parameters: Type.Object({
            tour: Type.String({ description: "剧本 id 或标题" }),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            try {
                const summary = deleteTour(workspaceRoot(ctx), params.tour);
                return {
                    content: [
                        {
                            type: "text",
                            text: `已删除剧本「${summary.title}」(id=${summary.id}, ${summary.stepCount} 帧)。`,
                        },
                    ],
                    details: { ...summary },
                };
            } catch (err) {
                return toolError(err);
            }
        },
    });
}
