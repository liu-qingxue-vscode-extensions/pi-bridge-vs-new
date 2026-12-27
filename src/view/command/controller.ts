/**
 * command/controller - 自由按钮容器的装配层(从 main.ts 拆出)
 *
 * [组成]
 *   CommandPanel(配置页) + createCommandHost(配置页路由) + store(数据)
 *   + icons(图标物化/兜底) + params(独立窗口参数收集)
 *
 * [对外给谁用]
 *   侧栏聊天页: push() 推 railCommands; newDraft/edit/remove/move/run 处理五个消息
 *   命令配置页: 内部由 createCommandHost 接住保存/取消
 */
import type { ChatPost } from "../chat/chat-post.js";

import * as vscode from "vscode";
import { CommandPanel } from "./index.js";
import { createCommandHost } from "./host.js";
import { createCommandIcons, type CommandIcons } from "./icons.js";
import { createCommandParams, type CommandPanelQueue, type CommandParams } from "./params.js";
import {
    buildCommandLine,
    collectIcons,
    findCommand,
    findParentCommand,
    moveCommand,
    needsInput,
    normalizeItem,
    readCommands,
    removeCommand,
    writeCommands,
    type CmdItem,
} from "./store.js";
import { createVSLogger } from "../../logger.js";
import { toErrorMessage } from "../../utils/fmt-err.js";

const log = createVSLogger("command/controller");

export interface CommandControllerDeps {
    extensionUri: vscode.Uri;
    /** context.globalStorageUri.fsPath(图标存这里) */
    storageDir: string;
    /** 推给侧栏聊天页(railCommands / sendText) */
    postChat: ChatPost;
    /** 交互面板(独立窗口参数收集复用它的队列) */
    interaction: CommandPanelQueue;
    /** 磁盘绝对路径 → webview URI(视图未就绪时返回 "") */
    toWebviewUri: (absPath: string) => string;
}

export class CommandController {
    private readonly panel: CommandPanel;
    private readonly icons: CommandIcons;
    private readonly params: CommandParams;

    constructor(private readonly deps: CommandControllerDeps) {
        this.icons = createCommandIcons({
            storageDir: deps.storageDir,
            toWebviewUri: deps.toWebviewUri,
        });
        this.params = createCommandParams({
            interaction: deps.interaction,
            postChat: deps.postChat,
        });
        deps.interaction.setLocalReplyHandler((id, res) => this.params.handleReply(id, res));

        // 配置页消息处理器依赖 save(要用到 this) → 先委托给可变引用
        let handleMessage: (kind: string, payload?: unknown) => void = () => {};
        this.panel = new CommandPanel(deps.extensionUri, (kind, payload) => {
            handleMessage(kind, payload);
        });
        handleMessage = createCommandHost({
            closePanel: () => this.panel.close(),
            save: (item, parentId) => this.save(item, parentId),
        });
    }

    /** 把自由按钮列表推给侧栏容器(每次现读配置; 图标转 URI + data 兜底) */
    push(): void {
        const mapItem = (x: CmdItem): CmdItem => {
            const { icon, iconData } = this.icons.forWeb(x.icon);
            return {
                ...x,
                ...(icon ? { icon } : {}),
                ...(iconData ? { iconData } : {}),
                ...(x.children ? { children: x.children.map(mapItem) } : {}),
            };
        };
        this.deps.postChat("railCommands", readCommands().map(mapItem));
    }

    // ═══════════════════════════════════════════════════════
    //  侧栏的五个动作(由 ChatHost 转发)
    // ═══════════════════════════════════════════════════════

    /** 侧栏「＋」:打开配置页新建(可能在某个收纳器里 → 带上父亲) */
    newDraft(parentId?: string): void {
        const parent = parentId ? findCommand(readCommands(), parentId) : undefined;
        this.panel.open(
            parent
                ? {
                    parent: {
                        id: parent.id,
                        label: parent.label,
                        command: parent.command,
                        lockCommand: parent.lockCommand === true,
                    },
                }
                : {},
            true,
        );
    }

    /** 侧栏「编辑...」:递归找到条目(子按钮也能改)
     *  子按钮必须带上 parent(宿主据此锁住类型/命令, 保存时写回收纳器 children) */
    edit(id: string): void {
        const items = readCommands();
        const item = findCommand(items, id);
        if (!item) {
            log.warn(`编辑按钮: 找不到 ${id}`);
            return;
        }
        const parent = findParentCommand(items, id);
        this.panel.open(
            parent
                ? {
                    ...item,
                    parent: {
                        id: parent.id,
                        label: parent.label,
                        command: parent.command,
                        lockCommand: parent.lockCommand === true,
                    },
                }
                : { ...item },
            false,
        );
    }

    /** 侧栏「删除」:递归删 + 清理图标文件 */
    async remove(id: string): Promise<void> {
        const all = readCommands();
        const hit = findCommand(all, id);
        if (hit) for (const ic of collectIcons(hit)) this.icons.remove(ic);
        await writeCommands(removeCommand(all, id));
        this.push();
        log.info(`删除按钮: ${hit?.label ?? id}`);
    }

    /** 侧栏拖拽重排(同容器内) */
    async move(id: string, targetId: string, before: boolean): Promise<void> {
        const items = readCommands();
        const ok = moveCommand(items, id, targetId, before === true);
        if (!ok) {
            log.warn(`拖拽重排未生效: ${id} → ${targetId}`);
            return;
        }
        await writeCommands(items);
        this.push();
        log.info(`拖拽重排: ${id} → ${before ? "前" : "后"}插到 ${targetId}`);
    }

    /** 侧栏点了按钮: 需要参数则先收集(独立窗口 / 串行弹窗), 否则直接发 */
    async run(id: string): Promise<void> {
        const item = findCommand(readCommands(), id);
        if (!item) {
            log.warn(`执行按钮: 找不到 ${id}`);
            return;
        }
        if (item.type === "group") return; // 收纳器不是用来执行的

        if (needsInput(item)) {
            if (item.inputMode === "panel") {
                this.params.collect(item);
                return;
            }
            const line = await this.collectSerial(item);
            if (!line) return; // 用户取消 → 什么都不发
            log.info(`执行按钮(串行): ${item.label} → ${line}`);
            this.deps.postChat("sendText", { text: line });
            return;
        }

        const line = buildCommandLine(item);
        log.info(`执行按钮: ${item.label} → ${line}`);
        this.deps.postChat("sendText", { text: line });
    }

    // ═══════════════════════════════════════════════════════
    //  内部: 串行参数收集 / 配置页保存
    // ═══════════════════════════════════════════════════════

    /** 串行弹 VS Code 原生控件(fixed 不弹; 取消 → undefined) */
    private async collectSerial(item: CmdItem): Promise<string | undefined> {
        const values: Record<string, string> = {};
        for (const f of item.fields ?? []) {
            if (f.kind === "fixed") {
                values[f.id] = f.value ?? "";
                continue;
            }
            if (f.kind === "select") {
                const pick = await vscode.window.showQuickPick(f.options ?? [], {
                    title: item.label,
                    placeHolder: f.label,
                    ignoreFocusOut: true,
                });
                if (pick === undefined) return undefined;
                values[f.id] = pick;
                continue;
            }
            const val = await vscode.window.showInputBox({
                title: item.label,
                prompt: f.label,
                placeHolder: f.subType === "number" ? "例如 42" : "",
                ignoreFocusOut: true,
                validateInput:
                    f.subType === "number"
                        ? (s: string) =>
                            /^-?\d+(\.\d+)?$/.test(s.trim())
                                ? undefined
                                : "这里要数字(可带负号 / 小数点 )"
                        : undefined,
            });
            if (val === undefined) return undefined;
            values[f.id] = val.trim();
        }
        return buildCommandLine(item, values);
    }

    /** 配置页「保存」: 父亲约束二次校验 + 图标物化 + normalize + 写回 + 重推 */
    private async save(item: Record<string, unknown>, parentId?: string): Promise<void> {
        try {
            const items = readCommands();
            const id = typeof item.id === "string" ? item.id : "";
            const parent = parentId ? findCommand(items, parentId) : undefined;

            if (parent) {
                item.type = "button"; // ① 收纳器里不能套收纳器
                if (parent.lockCommand && parent.command) {
                    item.command = parent.command; // ② 命令被锁死
                }
            }

            // 图标收进标准位置(带上旧图标 才能清掉上一张)
            const oldIcon = id ? findCommand(items, id)?.icon : undefined;
            if (typeof item.icon === "string") {
                item.icon = this.icons.materialize(item.icon, oldIcon) ?? "";
            }
            const clean = normalizeItem(item);

            if (parent) {
                const kids = [...(parent.children ?? [])];
                const ki = id ? kids.findIndex((x) => x.id === id) : -1;
                if (ki >= 0) kids[ki] = clean;
                else kids.push(clean);
                parent.children = kids;
                await writeCommands(items);
                log.info(`保存子按钮: ${clean.label} → 收纳器「${parent.label}」`);
            } else {
                const idx = id ? items.findIndex((x) => x.id === id) : -1;
                if (idx >= 0) {
                    items[idx] = clean;
                    log.info(`修改按钮: ${clean.label}`);
                } else {
                    items.push(clean);
                    log.info(`新增按钮: ${clean.label}`);
                }
                await writeCommands(items);
            }
            this.push();
            this.panel.close();
        } catch (err) {
            log.error(`保存按钮失败: ${toErrorMessage(err)}`);
        }
    }
}
