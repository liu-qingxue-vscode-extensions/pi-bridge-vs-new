/**
 * app/wire-commands - 注册扩展命令（剧本 / 提案 / 调试板 / 面板切换）
 */
import * as vscode from "vscode";
import type { Chat } from "../view/chat/index.js";
import type { ChatHost } from "../view/chat/host.js";
import type { DebugPanel } from "../view/debug/index.js";
import type { ProposalComments } from "../view/proposal-comments.js";
import type { ProposalTakeReview } from "../view/proposal-take-review.js";
import type { TourPlayer } from "../view/tour/player.js";
import type { PanelSwitch } from "../view/panel-switch.js";
import type { SkillsActions } from "../view/skills/actions.js";
import type { ToursActions } from "../view/tours/actions.js";
import type { InputEditService } from "../view/input-edit.js";
import { buildEditorSnippet } from "../view/editor-context.js";

/** 评论卡片里的 command URI 参数是 { id } 对象；运行时校验后取字符串 */
function commandProposalId(arg: unknown): string | undefined {
    if (!arg || typeof arg !== "object") return undefined;
    const id = Object.getOwnPropertyDescriptor(arg, "id")?.value;
    return typeof id === "string" && id ? id : undefined;
}

export interface CommandWiringDeps {
    chat: Chat;
    chatHost: ChatHost;
    debug: DebugPanel;
    proposal: ProposalComments;
    takeReview: ProposalTakeReview;
    tourPlayer: TourPlayer;
    panelSwitch: PanelSwitch;
    skillsActions: SkillsActions;
    toursActions: ToursActions;
    inputEdit: InputEditService;
}

export function wireCommands(deps: CommandWiringDeps): vscode.Disposable[] {
    const { chat, chatHost, debug, proposal, takeReview, tourPlayer, panelSwitch, skillsActions, toursActions, inputEdit } = deps;
    return [
        vscode.commands.registerCommand("pi-bridge.tourList", () => void tourPlayer.pickAndPlay()),
        vscode.commands.registerCommand("pi-bridge.tourNext", () => tourPlayer.next()),
        vscode.commands.registerCommand("pi-bridge.tourPrev", () => tourPlayer.prev()),
        vscode.commands.registerCommand("pi-bridge.tourStop", () => tourPlayer.stop()),
        vscode.commands.registerCommand("pi-bridge.proposalAccept", (arg: unknown) => {
            if (!chatHost.requireInPi()) return;
            if (takeReview.isActive()) {
                void takeReview.accept();
                return;
            }
            const id = commandProposalId(arg) ?? proposal.getCurrentProposalId();
            if (id) void proposal.accept(id);
        }),
        vscode.commands.registerCommand("pi-bridge.proposalReject", (arg: unknown) => {
            if (!chatHost.requireInPi()) return;
            if (takeReview.isActive()) {
                void takeReview.reject();
                return;
            }
            const id = commandProposalId(arg) ?? proposal.getCurrentProposalId();
            if (id) void proposal.reject(id);
        }),
        vscode.commands.registerCommand("pi-bridge.proposalToggleView", () => {
            if (!chatHost.requireInPi()) return;
            if (takeReview.isActive()) takeReview.toggleView();
            else proposal.toggleView();
        }),
        vscode.commands.registerCommand("pi-bridge.proposalToggleRequest", () => {
            if (!chatHost.requireInPi()) return;
            if (takeReview.isActive()) void takeReview.toggleRequestOnDecision();
            else void proposal.toggleRequestOnDecision();
        }),
        vscode.commands.registerCommand("pi-bridge.proposalPrevFile", () => {
            if (!chatHost.requireInPi()) return;
            if (takeReview.isActive()) void takeReview.prevFile();
        }),
        vscode.commands.registerCommand("pi-bridge.proposalNextFile", () => {
            if (!chatHost.requireInPi()) return;
            if (takeReview.isActive()) void takeReview.nextFile();
        }),
        vscode.commands.registerCommand("pi-bridge.proposalInjectContext", async () => {
            if (!chatHost.requireInPi()) return;
            const text = takeReview.isActive() ? takeReview.getInjectContext() : proposal.getInjectContext();
            if (!text) return;
            await vscode.env.clipboard.writeText(text);
            void vscode.window.showInformationMessage("提案上下文已复制到剪贴板");
        }),
        vscode.commands.registerCommand("pi-bridge.proposalReply", (reply: vscode.CommentReply) => {
            if (!chatHost.requireInPi()) return;
            if (!reply?.thread) return;
            if (takeReview.isActive()) takeReview.handleReply(reply.thread, reply.text ?? "");
            else proposal.handleReply(reply.thread, reply.text ?? "");
        }),
        vscode.commands.registerCommand("pi-bridge.focusInput", () => {
            chat.focusInput();
        }),
        vscode.commands.registerCommand("pi-bridge.editInputApply", () => {
            void inputEdit.applyActive();
        }),
        vscode.commands.registerCommand("pi-bridge.insertSelectionToInput", () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                void vscode.window.showWarningMessage("没有活动的编辑器");
                return;
            }
            chat.insertToInput(buildEditorSnippet(editor));
        }),
        vscode.commands.registerCommand("pi-bridge.showDebug", () => {
            // 只打开面板(显示已缓冲的事件)；绝不在这里启动 pi
            debug.show();
        }),
        vscode.commands.registerCommand("pi-bridge.showSessions", () => panelSwitch.show("session")),
        vscode.commands.registerCommand("pi-bridge.showSettings", () => panelSwitch.show("settings")),
        vscode.commands.registerCommand("pi-bridge.showSkills", () => {
            panelSwitch.show("skills");
            void skillsActions.refresh();
        }),
        vscode.commands.registerCommand("pi-bridge.showTours", () => {
            panelSwitch.show("tours");
            void toursActions.refresh();
        }),
    ];
}
