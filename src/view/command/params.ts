/**
 * command/params - 自由按钮的"独立窗口"参数收集(B33)
 *
 * [它是什么]
 *   用户点了一个 inputMode=panel 的按钮 → 把每个参数转成一个 UiReq
 *   推给交互面板(复用它的 select / input 控件和"一次填多题"机制)
 *   用户填完 → 拼成命令行 → postChat("sendText")
 *
 * [为什么能复用交互面板]
 *   UiReq 只需 method / title / options / placeholder,
 *   与 extension_ui_request 形状一致, 差别只在答复去处: 由本模块先分流
 */
import type { ChatPost } from "../chat/chat-post.js";

import type { UiReq } from "../../../pub-type/backend-interaction-msg.js";
import type { UiRes } from "../interaction/index.js";
import { buildCommandLine, newId, type CmdItem } from "./store.js";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("command/params");

/** 需要交互面板提供的那部分能力(方便测试替身) */
export interface CommandPanelQueue {
    pushMany(reqs: UiReq[]): void;
    dropTask(taskId: string): void;
    resolved(id: string): void;
    /** 注册本地答复分流器:返回 true = 已被本地任务消费(不要再回复 pi) */
    setLocalReplyHandler(handler: ((id: string, res: UiRes) => boolean) | null): void;
}

export interface CommandParamsDeps {
    interaction: CommandPanelQueue;
    postChat: ChatPost;
}

export interface CommandParams {
    /** 开始收集一条按钮的参数(全固定值 → 直接发送) */
    collect(item: CmdItem): void;
    /** 交互面板/侧栏的答复先经过这里: true = 是本地任务的答复 */
    handleReply(id: string, res: UiRes): boolean;
}

interface LocalTask {
    item: CmdItem;
    values: Record<string, string>;
    need: Set<string>;
    reqIds: string[];
    /** request id → field.id */
    idToField: Map<string, string>;
}

export function createCommandParams(deps: CommandParamsDeps): CommandParams {
    const tasks = new Map<string, LocalTask>();
    /** request id → taskId */
    const reqToTask = new Map<string, string>();

    const drop = (taskId: string): LocalTask | undefined => {
        const task = tasks.get(taskId);
        tasks.delete(taskId);
        if (task) for (const rid of task.reqIds) reqToTask.delete(rid);
        return task;
    };

    const collect = (item: CmdItem): void => {
        const values: Record<string, string> = {};
        const reqs: UiReq[] = [];
        const idToField = new Map<string, string>();
        const taskId = `local-${newId()}`;

        for (const f of item.fields ?? []) {
            if (f.kind === "fixed") {
                values[f.id] = f.value ?? "";
                continue;
            }
            // rid 带 task 前缀: 同一按钮点两次 field.id 会撞, 前端 answers 会串题
            const rid = `${taskId}:${f.id}`;
            idToField.set(rid, f.id);
            reqs.push({
                id: rid,
                method: f.kind === "select" ? "select" : "input",
                title: f.label || "参数",
                ...(f.kind === "select"
                    ? { options: f.options ?? [] }
                    : { placeholder: f.subType === "number" ? "(要数字 可带负号/小数点)" : "" }),
                prefill: "",
                source: "local",
                taskId,
            });
        }

        if (reqs.length === 0) {
            const line = buildCommandLine(item, values);
            log.info(`执行按钮(全固定值): ${item.label} → ${line}`);
            deps.postChat("sendText", { text: line });
            return;
        }

        tasks.set(taskId, {
            item,
            values,
            need: new Set(idToField.values()),
            reqIds: [...idToField.keys()],
            idToField,
        });
        for (const rid of idToField.keys()) reqToTask.set(rid, taskId);
        log.info(`参数收集(独立窗口): ${item.label} 共 ${reqs.length} 项`);
        deps.interaction.pushMany(reqs);
    };

    const handleReply = (id: string, res: UiRes): boolean => {
        const taskId = reqToTask.get(id);
        if (!taskId) return false; // 不归本地任务 → 给 pi
        const task = tasks.get(taskId);

        if (res.cancelled) {
            drop(taskId);
            deps.interaction.dropTask(taskId);
            log.info(`参数收集取消: ${task?.item.label ?? taskId}`);
            return true;
        }

        if (!task) {
            reqToTask.delete(id); // 迟到的答复
            deps.interaction.resolved(id);
            return true;
        }

        const fieldId = task.idToField.get(id);
        if (!fieldId) {
            deps.interaction.resolved(id);
            return true;
        }

        task.values[fieldId] = (res.value ?? "").trim();
        task.need.delete(fieldId);
        deps.interaction.resolved(id);
        if (task.need.size > 0) return true;

        drop(taskId);
        const line = buildCommandLine(task.item, task.values);
        log.info(`执行按钮(独立窗口): ${task.item.label} → ${line}`);
        deps.postChat("sendText", { text: line });
        return true;
    };

    return { collect, handleReply };
}
