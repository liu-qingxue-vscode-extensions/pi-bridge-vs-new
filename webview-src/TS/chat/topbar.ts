/**
 * topbar.ts - 顶栏:统计栏(花费 · out · cache · 电池)
 *
 * [数据源]message_end.message 的 usage / model(每轮对话结束更新一次 )
 * [电池语义]显示[剩余]上下文比例(reverse:越用越少 )
 *   分母来自 models.json 的 contextWindow(宿主推送的 modelLimits)
 *   拿不到分母 → 整个电池区显示 "?"(不显示绝对 token )
 */
import {
    sbCost,
    sbOut,
    sbCache,
    sbBattery,
    sbBatteryFill,
    sbBatteryPct,
    sbPiState,
    statusBarEl,
} from "./dom.js";
import { ui } from "./state.js";
import { fmtCost, fmtNum } from "./format.js";
import { Usage, SessionUsage, SessionUsageUpdate, PiStateFacts } from "../back-type.js";
import { popCostDelta } from "./cost-pop.js";
import { derivePiStateBadges } from "../../../src/bridge/pi-state.js";

/** 最近一次的 usage / model(分母表更新后要重画电池) */
let lastUsage: Usage | null = null;
let lastModel: string | null = null;
/** 本会话累计用量（顶部费用 / out / cache 用累计，电池仍用最近一次上下文） */
let sessionUsage: SessionUsage | null = null;
/** 上次累计花费（仅 live 增量飘点用；重放/切换时重置基线不飘） */
let lastCost: number | null = null;

/** 更新最近一次回答的 usage（电池分子 + 模型） */
export function updateStatusBar(usage: Usage, model?: string | null): void {
    lastUsage = usage;
    lastModel = model ?? null;
    renderStatusBar();
}

/** 本会话累计用量（含压缩 / 工具 / usage 条目） */
export function updateSessionUsage(update: SessionUsageUpdate): void {
    const { usage, live } = update;
    sessionUsage = usage;
    // 空会话（新建/清空）→ 同时清掉最近一次回答，电池回到未知状态
    if (
        usage.input === 0 &&
        usage.output === 0 &&
        usage.cacheRead === 0 &&
        usage.cacheWrite === 0 &&
        usage.totalTokens === 0 &&
        usage.cost === 0
    ) {
        lastUsage = null;
        lastModel = null;
    }
    // 只有运行中真实新增才飘点；重放/切会话/重建只更新基线
    if (live && lastCost !== null && usage.cost > lastCost) {
        popCostDelta(usage.cost - lastCost);
    }
    lastCost = usage.cost;
    renderStatusBar();
}

/** 分母表(modelLimits)更新后重画电池 */
export function refreshStatusBar(): void {
    renderStatusBar();
}

function renderStatusBar(): void {
    const usage = lastUsage;
    const model = lastModel;
    // 输入区下方的模型名[不再在这里改](B23 改成单一来源 )
    //
    // [为什么移除?]两个地方都写它 → 互相覆盖 实测踩到:
    //   · setModelInfo()  → 带供应商(gpt-5.6-luna (openai) )
    //   · 这里(message_end 时)→ 只有 id 且可能是[旧模型]
    //   结果:供应商被抹掉 切模型后显示不更新
    // 现在:模型名只由 model-picker.ts 的 setModelInfo() 负责
    //   数据源 = 探针 / 事件(都是 get_state 的权威值 )
    void model;

    // 花费（优先本会话累计；还没收到累计数据时退回单次回答）
    const costVal = sessionUsage ? sessionUsage.cost : (usage?.cost && usage.cost.total) || 0;
    sbCost.textContent = "¥ " + fmtCost(costVal);

    // 输出 token（本会话累计）
    const outVal = sessionUsage ? sessionUsage.output : usage?.output;
    sbOut.textContent = "out " + fmtNum(outVal);

    // 缓存命中率 = 累计 cacheRead / (累计 input + 累计 cacheRead)
    const inp = sessionUsage ? sessionUsage.input : Number(usage?.input) || 0;
    const cr = sessionUsage ? sessionUsage.cacheRead : Number(usage?.cacheRead) || 0;
    const hit = inp + cr > 0 ? Math.round((cr / (inp + cr)) * 100) : 0;
    sbCache.textContent = "cache " + hit + "%";

    // 电池 = [剩余]上下文比例（最近一次回答；分子缺失 totalTokens 时自己加）
    const total =
        usage
            ? Number(usage.totalTokens) ||
              inp + (Number(usage.output) || 0) + cr + (Number(usage.cacheWrite) || 0)
            : 0;
    const limit = model ? ui.modelLimits[model] : undefined;
    if (usage && typeof limit === "number" && limit > 0) {
        const usedPct = Math.max(0, Math.min(100, Math.round((total / limit) * 100)));
        const remain = 100 - usedPct; // 显示剩余
        statusBarEl.classList.remove("no-limit");
        sbBatteryFill.style.width = remain + "%"; // 填充 = 剩余
        sbBatteryPct.textContent = String(remain); // 数字在电池[内部]
        sbBattery.classList.toggle("low", remain <= 25);
        sbBattery.classList.toggle("empty", remain <= 5);
    } else {
        // 没有会话 / 拿不到分母：电池保留占位，内部显示问号、填充清零
        statusBarEl.classList.add("no-limit");
        sbBatteryFill.style.width = "0%";
        sbBattery.classList.remove("low", "empty");
        sbBatteryPct.textContent = "?";
    }
}


/** 更新顶栏右侧的 pi 状态文本项（依据宿主推来的事实快照） */
export function updatePiState(facts: PiStateFacts): void {
    const badges = derivePiStateBadges(facts);
    sbPiState.textContent = "";
    const titles: string[] = [];
    for (const b of badges) {
        const span = document.createElement("span");
        span.className = "sb-pi-badge";
        span.dataset.key = b.key;
        span.dataset.tone = b.tone;
        span.textContent = b.label;
        sbPiState.appendChild(span);
        titles.push(b.title || b.label);
    }
    sbPiState.title = titles.join("\n");
}
