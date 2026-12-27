/**
 * input/send.ts - 发送按钮状态、发送动作、agent/压缩忙碌态
 */
import { inputEl, messagesEl, sendBtn } from "../dom.js";
import { ui } from "../state.js";
import { post } from "../../post.js";
import { autoGrowNow } from "./height.js";
import { sendButtonState } from "./rules.js";
import type { BackMsg } from "../../back-type.js";

type AgentState = BackMsg<"agentState">["payload"];

/** 发送按钮的两个忙碌来源: agent 这一轮 / 上下文压缩(合成一个"工作中"态) */
let agentBusy = false;
let compactionBusy = false;

/** 按当前忙碌来源刷新发送按钮形态(转圈 + 点击=中断) */
function refreshSendButton(): void {
    const state = sendButtonState(agentBusy, compactionBusy);
    sendBtn.classList.toggle("busy", state.busy);
    sendBtn.title = state.title;
}

export function sendInput(): void {
    const text = inputEl.value.trim();
    if (!text) return;
    post({ kind: "prompt", text });
    ui.userAborted = false;
    inputEl.value = "";
    autoGrowNow();
    // 滚到底
    ui.autoScroll = true;
    messagesEl.scrollTop = messagesEl.scrollHeight;
}

export function setAgentState(state: AgentState): void {
    agentBusy = state === "working";
    refreshSendButton();
}

/** 压缩开始/结束(由 compactionStart/End patch 驱动)→ 发送按钮同样进入"工作中" */
export function setCompactionBusy(busy: boolean): void {
    compactionBusy = busy;
    refreshSendButton();
}
